// Run from frontend/ with node --test tests/terminal.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');

function setup() {
  const built = buildSync({
    stdin: {
      contents: `
        export { useTerminalStore } from './src/store/useTerminalStore';
        export { getDataClient } from './src/services/dataClient';
        export { mergeReplay } from './src/store/replayDelta';
        export { drawBars } from './src/components/chartSeries';
      `,
      resolveDir: process.cwd(),
    },
    platform: 'node', bundle: true, write: false, format: 'cjs',
    define: { 'import.meta.env': JSON.stringify({ VITE_DATA_MODE: 'api' }) },
  });
  const sockets = [];
  class Socket {
    static OPEN = 1;
    constructor() { sockets.push(this); }
    close() {}
    send(data) { this.last = JSON.parse(data); }
  }
  const mod = { exports: {} };
  const win = {
    setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
    addEventListener() {}, location: { protocol: 'http:', host: 'localhost' },
  };
  const storage = { getItem() { return null; }, removeItem() {} };
  new Function('module', 'exports', 'require', 'window', 'localStorage', 'WebSocket',
    built.outputFiles[0].text)(mod, mod.exports, require, win, storage, Socket);
  return { state: mod.exports.useTerminalStore.getState, client: mod.exports.getDataClient(), sockets,
    mergeReplay: mod.exports.mergeReplay, drawBars: mod.exports.drawBars };
}

test('chart updates match full redraws for appends, revisions, rolling windows and switches', () => {
  const { drawBars } = setup();
  function series(area) {
    const line = () => ({
      data: [], sets: 0, updates: 0,
      setData(data) { this.sets++; this.data = data; },
      update(point) {
        this.updates++;
        if (this.data.at(-1)?.time === point.time) this.data.pop();
        this.data.push(point);
      },
    });
    return { candle: area ? null : line(), area: area ? line() : null, volume: line(),
      averages: [line(), line(), line()] };
  }
  const all = Array.from({ length: 1501 }, (_, time) => ({
    time, open: 3, high: 7, low: 1, close: 2.005 + time % 5, volume: time * 11,
  }));
  for (const area of [false, true]) {
    const actual = series(area);
    let previous = null;
    const data = s => [s.candle ?? s.area, s.volume, ...s.averages].map(l => l.data);
    function check(bars, symbol = 'A', ma = !area) {
      const next = { bars, symbol, ma };
      const expected = series(area);
      drawBars(expected, null, next, 'up', 'down');
      drawBars(actual, previous, next, 'up', 'down');
      assert.deepEqual(data(actual), data(expected));
      // Independent P2 rounding reference, including half-cent boundaries.
      if (ma) [5, 10, 20].forEach((period, j) => {
        let sum = 0;
        const values = [];
        bars.forEach((bar, i) => {
          sum += bar.close;
          if (i >= period) sum -= bars[i - period].close;
          if (i >= period - 1) values.push(Number((sum / period).toFixed(2)));
        });
        assert.deepEqual(actual.averages[j].data.map(p => p.value), values);
      });
      previous = next;
    }
    for (let i = 1; i <= 25; i++) check(all.slice(0, i));
    check(all.slice(0, 25).map(x => ({ ...x })));
    check([...all.slice(0, 24), { ...all[24], close: 2 }]);
    assert.equal(actual.volume.updates, 25);
    assert.equal(actual.volume.sets, 1);
    check([{ ...all[0], high: 20 }, ...all.slice(1, 25)]);
    check(all.slice(0, 1500));
    check(all.slice(1));
    check(all.slice(1), 'B');
    check(all.slice(1), 'B', false);
    check(all.map((b, i) => ({ ...b, close: [0, 1.005, 2.675, 0.0049999999, 10.125, 999.99][i % 6] })));
    check([]);
  }
});

test('replay deltas preserve bars, daily marks and log ordering, or request a full read', () => {
  const { mergeReplay } = setup();
  const day = '2024-01-02';
  const bars = Array.from({ length: 1500 }, (_, time) => ({ time }));
  const mark = { [day]: [100, 100] };
  const base = { id: 'r', version: 3, interval: '1m', clock: day + ' 09:30',
    symbols: ['A', 'B'], stocks: [{ symbol: 'A', bars }, { symbol: 'B', bars: [] }],
    events: [1], cancelled: [2], curve: { '2024-01-01': [90, 100], [day]: [99, 100] } };
  const update = { ...base, version: 4, clock: day + ' 09:31',
    deltaFrom: { version: 3, clock: base.clock, events: 1, cancelled: 1 },
    stocks: [{ symbol: 'A', bars: [{ time: 1500 }] }, { symbol: 'B', bars: [] }],
    events: [3], cancelled: [4], curve: mark, marketCurve: { CN: mark, HK: mark, US: mark } };
  const next = mergeReplay(base, update);
  assert.equal(next.stocks[0].bars.length, 1500);
  assert.equal(next.stocks[0].bars[0].time, 1);
  assert.equal(next.stocks[0].bars.at(-1).time, 1500);
  assert.equal(next.stocks[1].bars, base.stocks[1].bars);
  assert.equal(base.stocks[0].bars[0].time, 0);
  assert.deepEqual(next.events, [3, 1]);
  assert.deepEqual(next.cancelled, [2, 4]);
  assert.deepEqual(next.curve, { '2024-01-01': [90, 100], ...mark });
  assert.equal(mergeReplay(next, update), null);
  assert.equal(mergeReplay(base, { ...update, id: 'other' }), null);
  assert.equal(mergeReplay(base, { ...update, symbols: ['A', 'B', 'C'] }), null);
  assert.equal(mergeReplay(base, { ...update, curve: {} }), null);
  for (const key of ['curve', 'marketCurve', 'stocks', 'symbols', 'events', 'cancelled', 'clock']) {
    assert.equal(mergeReplay(base, { ...update, [key]: null }), null);
  }
  for (const invalid of [null, { symbol: 'A' }, { symbol: 'A', bars: [null] }]) {
    assert.equal(mergeReplay(base, { ...update, stocks: [invalid, update.stocks[1]] }), null);
  }
  assert.equal(mergeReplay(base, next), next);
});

test('live quotes, session isolation, out-of-order responses and subscriptions', async () => {
  const { state, client, sockets } = setup();
  const a = '600519.SH', b = '000001.SZ', watch = '600000.SH';
  const start = Date.parse('2026-12-11T02:30:00Z') / 1000;
  const quote = symbol => ({
    symbol, price: symbol === b ? 9 : 110, prevClose: 100, market: 'CN', currency: 'CNY',
    volume: 200, updatedAt: new Date(start * 1000).toISOString(), sparkline: [100, 110],
  });
  const portfolio = owner => ({
    owner, accounts: { CN: {}, US: {}, HK: {} }, todayPnlCny: -5,
    totalEquityCny: 499995, totalCashCny: 488995, initialEquityCny: 500000,
  });
  const bars = async symbol => [{ time: start, close: quote(symbol).price, volume: 50, high: 110, low: 9 }];
  Object.assign(client, {
    getIndices: async () => [], getFxRates: async () => ({ CNY: 1 }),
    getStocks: async () => [quote(a), quote(b)], getCatalog: async () => ({ items: [] }),
    getMe: async () => ({ id: 'A' }), getWatchlist: async () => [watch],
    getPortfolioSummary: async () => portfolio('A'),
    getPositions: async () => [{ ...quote(a), quantity: 100, avgCost: 110.05,
      marketValue: 11000, currentPrice: 110, todayPnl: -5 }],
    getOrders: async () => [], getTrades: async () => [], getCashFlows: async () => [],
    getEquityCurve: async () => [], getKline: bars, getOrderBook: async symbol => ({ symbol }),
    getQuote: async symbol => quote(symbol),
  });
  await state().bootstrap();
  assert.ok(state().quotes[watch]);
  await state().setKlineInterval('1m');
  const tick = (price, seconds, volume) => client.streamHandlers.onEvent({
    type: 'quote', data: { ...quote(a), price, volume, updatedAt: new Date((start + seconds) * 1000).toISOString() },
  });
  tick(110, 10, 200);
  assert.equal(state().portfolio.todayPnlCny, -5);
  assert.equal(state().positions[0].todayPnl, -5);
  tick(111, 60, 240);
  tick(111, 60, 240);
  assert.equal(state().portfolio.todayPnlCny, 95);
  assert.equal(state().klineBars.length, 2);
  assert.equal(state().klineBars[1].time, start + 60);
  assert.equal(state().klineBars[1].volume, 40);

  const slowBars = Promise.withResolvers(), slowBook = Promise.withResolvers();
  client.getKline = symbol => symbol === a ? slowBars.promise : bars(symbol);
  client.getOrderBook = async symbol => symbol === a ? slowBook.promise : { symbol };
  const first = state().selectSymbol(a);
  await state().selectSymbol(b);
  slowBars.resolve(await bars(a));
  slowBook.resolve({ symbol: a });
  await first;
  assert.equal(state().orderBook.symbol, b);
  assert.equal(state().klineBars[0].close, 9);

  const old = Promise.withResolvers();
  client.getPortfolioSummary = () => old.promise;
  const stale = state().refreshAccountData();
  state().logout();
  client.login = async () => ({ user: { id: 'B' } });
  client.getPortfolioSummary = async () => portfolio('B');
  client.getPositions = async () => [];
  await state().login('B', 'test');
  old.resolve(portfolio('A'));
  await stale;
  assert.equal(state().portfolio.owner, 'B');
  assert.deepEqual(state().positions, []);
  client.getEquityCurve = async (_range, _market, overview) => {
    assert.equal(overview, true);
    return { portfolio: portfolio('combined'), positions: [], equityCurve: [] };
  };
  client.getPortfolioSummary = client.getPositions = async () => { throw new Error('duplicate valuation'); };
  await state().refreshAccountData();
  assert.equal(state().portfolio.owner, 'combined');
  for (let i = 0; i < 210; i++) await state().selectSymbol(String(601000 + i) + '.SH');
  state().reconnectStream();
  const current = sockets.at(-1);
  current.readyState = 1;
  current.onopen();
  sockets[0].onclose();
  assert.equal(state().connectionStatus, 'connected');
  assert.ok(current.last.symbols.length <= 15);
  assert.ok(current.last.symbols.includes('601209.SH'));
});

test('activeMarket isolation switches symbols cleanly and remembers per-market selection', async () => {
  const { state, client } = setup();
  const makeQuote = (symbol, market, currency) => ({
    symbol,
    code: symbol.split('.')[0],
    name: symbol,
    enName: symbol,
    market,
    currency,
    sector: 'Tech',
    price: 100,
    prevClose: 99,
    open: 99,
    high: 101,
    low: 98,
    change: 1,
    changePercent: 1.01,
    volume: 1000,
    turnover: 100000,
    marketCap: 1e9,
    peRatio: 20,
    lotSize: market === 'US' ? 1 : 100,
    priceLimitPct: market === 'CN' ? 10 : null,
    tPlus: market === 'CN' ? 1 : 0,
    status: 'OPEN',
    sparkline: [99, 100],
    updatedAt: new Date().toISOString(),
  });

  const cn1 = makeQuote('600519.SH', 'CN', 'CNY');
  const cn2 = makeQuote('300750.SZ', 'CN', 'CNY');
  const us1 = makeQuote('NVDA.US', 'US', 'USD');
  const us2 = makeQuote('AAPL.US', 'US', 'USD');
  const hk1 = makeQuote('03690.HK', 'HK', 'HKD');
  const all = { '600519.SH': cn1, '300750.SZ': cn2, 'NVDA.US': us1, 'AAPL.US': us2, '03690.HK': hk1 };
  const catalogCalls = [];

  Object.assign(client, {
    getIndices: async () => [],
    getFxRates: async () => ({ CNY: 1, USD: 7.2, HKD: 0.92, updatedAt: '' }),
    getStocks: async ({ market } = {}) =>
      Object.values(all).filter((q) => !market || market === 'ALL' || q.market === market),
    getCatalog: async ({ market, sort, page = 1 } = {}) => {
      catalogCalls.push({ market, sort, page });
      const rows = Object.values(all).filter((q) => !market || market === 'ALL' || q.market === market);
      return {
        items: page === 1 ? rows.slice(0, 1) : rows.slice(1),
        total: rows.length,
        totalsByMarket: { CN: 2, US: 2, HK: 1 },
      };
    },
    getMe: async () => null,
    getKline: async () => [{ time: 1700000000, open: 99, high: 101, low: 98, close: 100, volume: 10 }],
    getOrderBook: async (symbol) => ({ symbol, asks: [], bids: [], recentTrades: [], updatedAt: '' }),
    getQuote: async (symbol) => all[symbol],
  });

  await state().bootstrap();
  assert.equal(state().activeMarket, 'CN');
  assert.equal(state().activeSymbol, '600519.SH');

  // Switch CN stock to 300750.SZ, then switch to US, HK, and back to CN
  await state().selectSymbol('300750.SZ');
  assert.equal(state().activeMarket, 'CN');

  await state().setActiveMarket('US');
  assert.equal(state().activeMarket, 'US');
  assert.equal(state().activeSymbol, 'NVDA.US');
  assert.ok(catalogCalls.some((c) => c.market === 'US' && c.sort === 'changePercent' && c.page === 1));

  // Pagination loads page 2 of US market
  await state().loadMoreMarketQuotes('US');
  assert.ok(catalogCalls.some((c) => c.market === 'US' && c.page === 2));
  assert.ok(state().quotes['AAPL.US']);

  await state().setActiveMarket('HK');
  assert.equal(state().activeMarket, 'HK');
  assert.equal(state().activeSymbol, '03690.HK');

  await state().setActiveMarket('CN');
  assert.equal(state().activeMarket, 'CN');
  assert.equal(state().activeSymbol, '300750.SZ');
});
