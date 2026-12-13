import type {
  CurrencyType,
  MarketType,
  KlineBar,
  StockQuote,
  OrderRecord,
  TradeFill,
  CashFlowRecord,
  EquityRange,
  EquityPoint,
  FxRates,
  PortfolioSummary,
  PositionItem,
  MarketCashBalance,
  CatalogSortKey,
} from '../types/domain';

export type Save = {
  id: string;
  version: number;
  interval: '1d' | '1m';
  clock: string;
  start: string;
  symbols: string[];
  capital: number;
  market: MarketType | 'ALL';
};

type Stock = {
  symbol: string;
  name: string;
  market: MarketType;
  currency: CurrencyType;
  lot: number;
  qty: number;
  available: number;
  cost: number;
  value: number;
  bars: KlineBar[];
  tradable: boolean;
  previous: number | null;
  session: Omit<KlineBar, 'time'> | null;
};

type Ticket = {
  symbol: string;
  market: MarketType;
  side: 'BUY' | 'SELL';
  qty: number;
  price: number;
  id: string;
  created?: string;
  reserved: number;
  time?: string;
};

type Entry = Omit<Ticket, 'side' | 'reserved'> & {
  time: string;
  side: 'BUY' | 'SELL' | 'DEPOSIT';
  fee: number;
  amount: number;
  requested: number;
  limit?: boolean;
};

export type Game = Save & {
  currency: CurrencyType;
  cash: number;
  equity: number;
  finished: boolean;
  accounts: Record<MarketType, MarketCashBalance>;
  stocks: Stock[];
  pending: Ticket[];
  cancelled: Ticket[];
  events: Entry[];
  curve: Record<string, [number, number]>;
  marketCurve?: Partial<Record<MarketType, Record<string, [number, number]>>>;
};

export const currencies: Record<MarketType, CurrencyType> = { CN: 'CNY', US: 'USD', HK: 'HKD' };
const round = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number, base: number) => (base ? (n / base) * 100 : 0);

function marketOf(symbol: string, fallback: MarketType = 'CN'): MarketType {
  if (symbol.endsWith('.US')) return 'US';
  if (symbol.endsWith('.HK')) return 'HK';
  if (symbol.endsWith('.SH') || symbol.endsWith('.SZ') || symbol.endsWith('.BJ')) return 'CN';
  return fallback;
}

function stamp(t: string, market: MarketType) {
  return t.length > 10 ? t.replace(' ', 'T') + ':00' : t + (market === 'CN' ? 'T15:00:00' : 'T16:00:00');
}

export function quotesFor(game: Game): Record<string, StockQuote> {
  const quotes: Record<string, StockQuote> = {};
  for (const s of game.stocks) {
    const last = s.bars.at(-1);
    if (!last) continue;
    const market = s.market || marketOf(s.symbol);
    const currency = s.currency || currencies[market];
    const { symbol, name } = s;
    const { open, high, low, volume } = s.session ?? last;
    const price = last.close;
    const prevClose = s.previous ?? 0;
    const change = prevClose ? price - prevClose : 0;
    quotes[symbol] = {
      symbol,
      name,
      code: symbol.split('.')[0],
      enName: '',
      market,
      currency,
      sector: '历史行情',
      price,
      prevClose,
      open,
      high,
      low,
      change,
      changePercent: pct(change, prevClose),
      volume,
      turnover: price * volume,
      marketCap: 0,
      peRatio: 0,
      lotSize: s.lot,
      priceLimitPct: null,
      tPlus: market === 'CN' ? 1 : 0,
      status: s.tradable ? 'OPEN' : 'CLOSED',
      sparkline: s.bars.slice(-30).map((b) => b.close),
      updatedAt: stamp(game.clock, market),
    };
  }
  return quotes;
}

export function historicalCatalog(
  quotes: Record<string, StockQuote>,
  params: {
    page?: number;
    pageSize?: number;
    sort?: CatalogSortKey;
    order?: 'asc' | 'desc';
    market?: MarketType | 'ALL';
  } = {}
) {
  const { page = 1, pageSize = 50, sort = 'changePercent', order = 'desc', market = 'ALL' } = params;
  const allRows = Object.values(quotes);
  const totalsByMarket: Record<MarketType, number> = { CN: 0, US: 0, HK: 0 };
  allRows.forEach((q) => totalsByMarket[q.market]++);
  const rows = market === 'ALL' ? allRows : allRows.filter((q) => q.market === market);
  const ranked = (key: CatalogSortKey, asc = false) =>
    [...rows].sort((a, b) => (a[key] - b[key]) * (asc ? 1 : -1));
  return {
    page,
    pageSize,
    market,
    total: rows.length,
    totalsByMarket,
    items: ranked(sort, order === 'asc').slice((page - 1) * pageSize, page * pageSize),
    highlights: {
      gainers: ranked('changePercent').slice(0, 3),
      losers: ranked('changePercent', true).slice(0, 3),
      active: ranked('turnover').slice(0, 3),
    },
  };
}

export function ledger(game: Game, fxRates: FxRates, range: EquityRange, market?: MarketType) {
  const { clock } = game;
  const names = new Map(game.stocks.map((s) => [s.symbol, s.name]));
  const orders: OrderRecord[] = [];
  const trades: TradeFill[] = [];
  const cashFlows: CashFlowRecord[] = [];
  const day = clock.slice(0, 10);

  const accounts = {} as Record<MarketType, MarketCashBalance>;
  const runningBalance: Record<MarketType, number> = { CN: 0, US: 0, HK: 0 };

  for (const m of ['CN', 'US', 'HK'] as const) {
    const src = game.accounts?.[m];
    const available = Number(src?.available ?? 0);
    const frozen = Number(src?.frozen ?? 0);
    const marketValue = Number(src?.marketValue ?? 0);
    const initialCapital = Number(src?.initialCapital ?? 0);
    accounts[m] = {
      market: m,
      currency: currencies[m],
      available,
      frozen,
      marketValue,
      initialCapital,
    };
    runningBalance[m] = round(available + frozen);
  }

  const stockInfo = (symbol: string, fallbackMarket: MarketType = 'CN') => {
    const m = marketOf(symbol, fallbackMarket);
    return { symbol, name: names.get(symbol) ?? symbol, market: m, currency: currencies[m] };
  };

  for (const o of [...game.pending, ...game.cancelled]) {
    const info = stockInfo(o.symbol, o.market);
    orders.push({
      ...info,
      id: o.id,
      side: o.side,
      orderType: 'LIMIT',
      price: o.price,
      quantity: o.qty,
      filledPrice: null,
      filledQuantity: 0,
      fee: 0,
      status: o.time ? 'CANCELLED' : 'PENDING',
      createdAt: stamp(o.created ?? game.start, info.market),
      updatedAt: stamp(o.time ?? o.created ?? game.start, info.market),
    });
  }

  game.events.forEach((e, i) => {
    const id = e.id ?? 'event-' + (game.events.length - i);
    const m: MarketType = e.market || (e.symbol ? marketOf(e.symbol) : 'CN');
    const cur = currencies[m];
    const time = stamp(e.time, m);
    cashFlows.push({
      id,
      currency: cur,
      symbol: e.symbol || undefined,
      type: e.side,
      amount: e.amount,
      balanceAfter: runningBalance[m],
      createdAt: time,
      description: e.side === 'DEPOSIT' ? '历史账户充值' : (e.side === 'BUY' ? '买入 ' : '卖出 ') + e.symbol + '（含手续费）',
    });
    runningBalance[m] = round(runningBalance[m] - e.amount);
    if (e.side === 'DEPOSIT') return;
    const base = { ...stockInfo(e.symbol, m), id, side: e.side, quantity: e.qty, fee: e.fee };
    orders.push({
      ...base,
      orderType: e.limit ? 'LIMIT' : 'MARKET',
      price: e.requested,
      filledPrice: e.price,
      filledQuantity: e.qty,
      status: 'FILLED',
      createdAt: stamp(e.created ?? e.time, m),
      updatedAt: time,
    });
    trades.push({
      ...base,
      orderId: id,
      price: e.price,
      amount: round(e.qty * e.price),
      executedAt: time,
    });
  });

  for (const m of ['CN', 'US', 'HK'] as const) {
    if (runningBalance[m] > 0 || accounts[m].initialCapital > 0) {
      cashFlows.push({
        id: 'base-' + m,
        currency: currencies[m],
        type: 'INIT',
        amount: runningBalance[m],
        balanceAfter: runningBalance[m],
        createdAt: stamp(game.start, m),
        description: '历史起始本金',
      });
    }
  }

  orders.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  let totalCashCny = 0;
  let totalMvCny = 0;
  let initialEquityCny = 0;
  for (const m of ['CN', 'US', 'HK'] as const) {
    const rate = fxRates[currencies[m]];
    totalCashCny += (accounts[m].available + accounts[m].frozen) * rate;
    totalMvCny += accounts[m].marketValue * rate;
    initialEquityCny += accounts[m].initialCapital * rate;
  }
  totalCashCny = round(totalCashCny);
  totalMvCny = round(totalMvCny);
  initialEquityCny = round(initialEquityCny);
  const totalEquityCny = round(totalCashCny + totalMvCny);

  const positions: PositionItem[] = game.stocks
    .filter((s) => s.qty > 0)
    .map((s) => {
      const m = s.market || marketOf(s.symbol);
      const cur = currencies[m];
      const currentPrice = s.bars.at(-1)!.close;
      const ref = s.previous ?? currentPrice;
      const todayPnl = game.events
        .filter((e) => e.symbol === s.symbol && e.time.startsWith(day))
        .reduce((v, e) => v + (e.side === 'BUY' ? 1 : -1) * (ref - e.price) * e.qty - e.fee, (currentPrice - ref) * s.qty);
      return {
        ...stockInfo(s.symbol, m),
        quantity: s.qty,
        availableQuantity: s.available,
        frozenQuantity: game.pending
          .filter((o) => o.symbol === s.symbol && o.side === 'SELL')
          .reduce((v, o) => v + o.qty, 0),
        avgCost: s.cost / s.qty,
        currentPrice,
        marketValue: s.value,
        unrealizedPnl: round(s.value - s.cost),
        unrealizedPnlPercent: pct(s.value - s.cost, s.cost),
        todayPnl: round(todayPnl),
        weightPercent: pct(s.value * fxRates[cur], totalEquityCny),
      };
    });

  const points = Object.entries({ ...game.curve, [day]: [totalEquityCny, initialEquityCny] }).sort(([a], [b]) =>
    a.localeCompare(b)
  );
  const prev = points.at(-2)?.[1];
  const basis = prev ? prev[0] + initialEquityCny - prev[1] : initialEquityCny;

  const portfolio: PortfolioSummary = {
    baseCurrency: 'CNY',
    totalEquityCny,
    totalCashCny,
    totalMarketValueCny: totalMvCny,
    initialEquityCny,
    totalPnlCny: round(totalEquityCny - initialEquityCny),
    totalPnlPercent: pct(totalEquityCny - initialEquityCny, initialEquityCny),
    todayPnlCny: round(totalEquityCny - basis),
    todayPnlPercent: pct(totalEquityCny - basis, basis),
    accounts,
    updatedAt: stamp(clock, 'CN'),
  };

  const days = { '7D': 7, '1M': 30, '3M': 90, ALL: Infinity }[range];
  const curveSource = market
    ? Object.entries({
        ...(game.marketCurve?.[market] ?? {}),
        [day]: [
          round(accounts[market].available + accounts[market].frozen + accounts[market].marketValue),
          round(accounts[market].initialCapital),
        ] as [number, number],
      }).sort(([a], [b]) => a.localeCompare(b))
    : points;
  const equityCurve: EquityPoint[] = curveSource
    .filter(([date]) => Date.parse(day) - Date.parse(date) < days * 86400000)
    .map(([date, [value, capital]]) => ({
      date,
      portfolioValue: round(value),
      portfolioReturnPct: pct(value - capital, capital),
      benchmarkReturnPct: 0,
    }));

  return { portfolio, positions, orders, trades, cashFlows, equityCurve };
}
