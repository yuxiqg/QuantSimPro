// Run from frontend/ with node --test tests/terminal.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');

function setup() {
  const built = buildSync({
    stdin: {
      contents: "export { useTerminalStore } from './src/store/useTerminalStore'; export { getDataClient } from './src/services/dataClient';",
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
  return { state: mod.exports.useTerminalStore.getState, client: mod.exports.getDataClient(), sockets };
}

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
