import { updateBars } from './liveBars';
import { create } from 'zustand';
import { getDataClient } from '../services/dataClient';
import type {
  CashFlowRecord,
  Capital,
  MarketType,
  ColorScheme,
  ConnectionStatus,
  DataMode,
  EquityPoint,
  EquityRange,
  FxRates,
  KlineBar,
  KlineInterval,
  MarketIndex,
  OrderBook,
  OrderRecord,
  PlaceOrderRequest,
  PortfolioSummary,
  PositionItem,
  StockQuote,
  TradeFill,
  UserProfile,
} from '../types/domain';
import { inferMarketFromSymbol, MARKET_META, roundMoney } from '../utils/finance';

export type NavTab = 'trade' | 'markets' | 'portfolio' | 'orders' | 'history';
export type TradingMode = 'live' | 'history';

export interface ToastItem {
  id: string;
  kind: 'success' | 'error' | 'info';
  title: string;
  detail?: string;
}

export interface TerminalState {
  // App Shell & Preferences
  initialized: boolean;
  dataMode: DataMode;
  connectionStatus: ConnectionStatus;
  activeTab: NavTab;
  tradingMode: TradingMode;
  theme: 'dark' | 'light';
  colorScheme: ColorScheme;
  searchOpen: boolean;
  authModalOpen: boolean;
  toasts: ToastItem[];

  // User
  user: UserProfile | null;

  // Market Data
  indices: MarketIndex[];
  fxRates: FxRates;
  quotes: Record<string, StockQuote>;
  quoteOrder: string[];
  priceFlash: Record<string, 'up' | 'down' | null>;

  // Active Trade Terminal State
  activeMarket: MarketType;
  lastSymbolByMarket: Record<MarketType, string>;
  marketCatalogPage: Record<MarketType, number>;
  marketCatalogTotal: Record<MarketType, number>;
  marketCatalogLoading: boolean;
  activeSymbol: string;
  klineInterval: KlineInterval;
  klineBars: KlineBar[];
  klineLoading: boolean;
  orderBook: OrderBook | null;
  selectedLimitPrice: number | null; // 点击盘口档位时回填到下单面板

  // Portfolio & Orders
  watchlist: string[];
  portfolio: PortfolioSummary | null;
  positions: PositionItem[];
  orders: OrderRecord[];
  trades: TradeFill[];
  cashFlows: CashFlowRecord[];
  equityRange: EquityRange;
  equityCurve: EquityPoint[];

  // Actions
  bootstrap: () => Promise<void>;
  reconnectStream: () => void;
  mergeQuotes: (list: StockQuote[]) => void;
  setActiveTab: (tab: NavTab) => void;
  setTradingMode: (mode: TradingMode) => void;
  toggleTheme: () => void;
  toggleColorScheme: () => void;
  setSearchOpen: (open: boolean) => void;
  setAuthModalOpen: (open: boolean) => void;
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;

  selectSymbol: (symbol: string, switchToTrade?: boolean) => Promise<void>;
  setActiveMarket: (market: MarketType) => Promise<void>;
  loadMoreMarketQuotes: (market?: MarketType) => Promise<void>;
  setKlineInterval: (interval: KlineInterval) => Promise<void>;
  setSelectedLimitPrice: (price: number | null) => void;
  toggleWatchlist: (symbol: string) => Promise<void>;

  submitOrder: (req: PlaceOrderRequest) => Promise<OrderRecord>;
  cancelOrder: (orderId: string) => Promise<void>;
  refreshAccountData: () => Promise<void>;
  setEquityRange: (range: EquityRange) => Promise<void>;

  login: (account: string, password: string) => Promise<void>;
  register: (username: string, email: string, password: string, capital: Capital) => Promise<void>;
  logout: () => void;
  resetAccount: () => Promise<void>;
  deposit: (market: MarketType, amount: number) => Promise<void>;
}

const THEME_KEY = 'quantsim_theme';
const SCHEME_KEY = 'quantsim_color_scheme';
const MARKET_KEY = 'quantsim_active_market';

function readInitialMarket(): MarketType {
  if (typeof localStorage === 'undefined') return 'CN';
  const saved = localStorage.getItem(MARKET_KEY);
  return saved === 'US' || saved === 'HK' || saved === 'CN' ? saved : 'CN';
}

function saveActiveMarket(market: MarketType) {
  if (typeof localStorage !== 'undefined' && typeof localStorage.setItem === 'function') {
    localStorage.setItem(MARKET_KEY, market);
  }
}

function syncDesktopTitlebar(theme: 'dark' | 'light') {
  if (typeof window === 'undefined') return;
  const api = (window as unknown as { pywebview?: { api?: { set_titlebar_theme?: (t: string) => void } } }).pywebview?.api;
  api?.set_titlebar_theme?.(theme);
}

function applyHtmlPreferences(theme: 'dark' | 'light', scheme: ColorScheme) {
  if (typeof document === 'undefined') return;
  const html = document.documentElement;
  if (theme === 'dark') {
    html.classList.add('dark');
  } else {
    html.classList.remove('dark');
  }
  html.setAttribute('data-color-scheme', scheme);
  syncDesktopTitlebar(theme);
}

const initialTheme = (typeof localStorage !== 'undefined' && localStorage.getItem(THEME_KEY) === 'light'
  ? 'light'
  : 'dark') as 'dark' | 'light';
const initialScheme = (typeof localStorage !== 'undefined' && localStorage.getItem(SCHEME_KEY) === 'intl'
  ? 'intl'
  : 'cn') as ColorScheme;
const initialMarket: MarketType = readInitialMarket();

applyHtmlPreferences(initialTheme, initialScheme);
if (typeof window !== 'undefined') {
  window.addEventListener('pywebviewready', () => {
    const t = localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark';
    syncDesktopTitlebar(t);
  });
}

let session = 0;
let accountRequest = 0;
let curveRequest = 0;
let symbolRequest = 0;
let barRequest = 0;
let bookRequest = 0;
let pendingBook: string | null = null;
let lastBarCheck = 0;
let lastBookCheck = 0;
let lastAccountCheck = 0;
let subscriptions = new Set<string>();
let starting = false;

const emptyAccount = {
  user: null, watchlist: [], portfolio: null, positions: [], orders: [], trades: [],
  cashFlows: [], equityCurve: [], toasts: [],
};

function syncSubscriptions() {
  const { activeMarket, activeSymbol, positions, watchlist, quoteOrder, quotes } = useTerminalStore.getState();
  const client = getDataClient();
  const marketTop = quoteOrder.filter((s) => quotes[s]?.market === activeMarket).slice(0, 12);
  const topFallback = marketTop.length > 0 ? marketTop : quoteOrder.slice(0, 12);
  const desired = new Set([activeSymbol, ...positions.map(p => p.symbol), ...watchlist, ...topFallback]);
  const next = new Set([...desired].slice(0, 200));
  client.unsubscribe([...subscriptions].filter(s => !next.has(s)));
  client.subscribe([...next].filter(s => !subscriptions.has(s)));
  subscriptions = next;
}

async function loadMissingQuotes() {
  const version = session;
  const state = useTerminalStore.getState();
  const missing = [...new Set([...state.watchlist, ...state.positions.map(p => p.symbol)])]
    .filter(symbol => !state.quotes[symbol]);
  for (let i = 0; i < missing.length && session === version; i += 8) {
    const results = await Promise.allSettled(missing.slice(i, i + 8).map(s => getDataClient().getQuote(s)));
    if (session !== version) return;
    state.mergeQuotes(results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []));
  }
}

async function loadBook(symbol: string, background = false) {
  if (background && pendingBook === symbol) return;
  pendingBook = symbol;
  lastBookCheck = Date.now();
  const request = ++bookRequest;
  const book = await getDataClient().getOrderBook(symbol).catch(() => null);
  if (request === bookRequest) pendingBook = null;
  if (request === bookRequest && book?.symbol === symbol && useTerminalStore.getState().activeSymbol === symbol) {
    useTerminalStore.setState({ orderBook: book });
  }
}

async function loadBars(background = false) {
  const request = ++barRequest;
  const { activeSymbol, klineInterval, pushToast } = useTerminalStore.getState();
  const limit = klineInterval === '1d' || klineInterval === '1w' ? 2000 : 1000;
  lastBarCheck = Date.now();
  try {
    const bars = await getDataClient().getKline(activeSymbol, klineInterval, limit);
    if (request !== barRequest) return;
    const current = useTerminalStore.getState().klineBars;
    const last = current.at(-1);
    if (background && last) {
      // A cached history response can trail a live bar by one period.
      const history = bars.filter(b => b.time < last.time);
      const latest = bars.find(b => b.time === last.time);
      if ((bars.at(-1)?.time ?? 0) <= last.time) {
        const merged = latest ? { ...latest, close: last.close, high: Math.max(latest.high, last.high),
          low: Math.min(latest.low, last.low), volume: Math.max(latest.volume, last.volume) } : last;
        useTerminalStore.setState({ klineBars: [...history.slice(-(limit - 1)), merged] });
        return;
      }
    }
    useTerminalStore.setState({ klineBars: bars });
  } catch {
    if (!background && request === barRequest) pushToast({ kind: 'error', title: 'K 线暂不可用' });
  } finally {
    if (request === barRequest) useTerminalStore.setState({ klineLoading: false });
  }
}

async function openAccount(user: UserProfile, version: number) {
  if (version !== session) return;
  const client = getDataClient();
  useTerminalStore.setState({ ...emptyAccount, user, authModalOpen: false });
  const state = useTerminalStore.getState();
  state.reconnectStream();
  const watchlist = await client.getWatchlist().catch(() => []);
  if (version !== session) return;
  useTerminalStore.setState({ watchlist });
  syncSubscriptions();
  await state.refreshAccountData();
}

export const useTerminalStore = create<TerminalState>((set, get) => ({
  initialized: false,
  dataMode: getDataClient().mode,
  connectionStatus: 'connecting',
  activeTab: 'trade',
  tradingMode: 'live',
  theme: initialTheme,
  colorScheme: initialScheme,
  searchOpen: false,
  authModalOpen: false,
  toasts: [],

  user: null,

  indices: [],
  fxRates: { CNY: 1, USD: 7.24, HKD: 0.93, updatedAt: new Date().toISOString() },
  quotes: {},
  quoteOrder: [],
  priceFlash: {},

  activeMarket: initialMarket,
  lastSymbolByMarket: {
    CN: MARKET_META.CN.defaultSymbol,
    US: MARKET_META.US.defaultSymbol,
    HK: MARKET_META.HK.defaultSymbol,
  },
  marketCatalogPage: { CN: 0, US: 0, HK: 0 },
  marketCatalogTotal: { CN: 0, US: 0, HK: 0 },
  marketCatalogLoading: false,
  activeSymbol: MARKET_META[initialMarket].defaultSymbol,
  klineInterval: '1d',
  klineBars: [],
  klineLoading: false,
  orderBook: null,
  selectedLimitPrice: null,

  watchlist: [],
  portfolio: null,
  positions: [],
  orders: [],
  trades: [],
  cashFlows: [],
  equityRange: '1M',
  equityCurve: [],

  pushToast: (toast) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 4200);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setActiveTab: (tab) => {
    if (tab === 'history') {
      set({ tradingMode: 'history' });
    } else {
      set({ activeTab: tab });
    }
  },

  setTradingMode: (mode) => {
    set({ tradingMode: mode });
    if (mode === 'live') {
      void get().refreshAccountData();
    }
  },

  toggleTheme: () => {
    const next = get().theme === 'dark' ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyHtmlPreferences(next, get().colorScheme);
    set({ theme: next });
  },

  toggleColorScheme: () => {
    const next: ColorScheme = get().colorScheme === 'cn' ? 'intl' : 'cn';
    localStorage.setItem(SCHEME_KEY, next);
    applyHtmlPreferences(get().theme, next);
    set({ colorScheme: next });
    get().pushToast({
      kind: 'info',
      title: next === 'cn' ? '已切换为红涨绿跌（中文习惯）' : '已切换为绿涨红跌（国际习惯）',
    });
  },

  setSearchOpen: (open) => set({ searchOpen: open }),
  setAuthModalOpen: (open) => set({ authModalOpen: open }),
  setSelectedLimitPrice: (price) => set({ selectedLimitPrice: price }),

  bootstrap: async () => {
    if (get().initialized || starting) return;
    starting = true;
    const version = session;
    const selection = symbolRequest;
    const client = getDataClient();

    try {
      const currentMarket = get().activeMarket;
      const [indices, fxRates, stockList, catalogPage, user] = await Promise.all([
        client.getIndices(),
        client.getFxRates(),
        client.getStocks({ limit: 50 }),
        client
          .getCatalog({ market: currentMarket, sort: 'changePercent', order: 'desc', page: 1, pageSize: 50 })
          .catch(() => null),
        client.getMe(),
      ]);

      const quotesMap: Record<string, StockQuote> = {};
      const order: string[] = [];
      for (const s of [...stockList, ...(catalogPage?.items ?? [])]) {
        if (!quotesMap[s.symbol]) {
          order.push(s.symbol);
        }
        quotesMap[s.symbol] = s;
      }

      const preferred = MARKET_META[currentMarket].defaultSymbol;
      const marketFirst = order.find((sym) => quotesMap[sym]?.market === currentMarket);
      const defaultSymbol =
        quotesMap[preferred]?.market === currentMarket
          ? preferred
          : marketFirst || (quotesMap['600519.SH'] ? '600519.SH' : order[0] || '600519.SH');

      set((state) => ({
        initialized: true,
        indices,
        fxRates,
        marketCatalogPage: catalogPage?.items?.length
          ? { ...state.marketCatalogPage, [currentMarket]: 1 }
          : state.marketCatalogPage,
        marketCatalogTotal: catalogPage?.totalsByMarket
          ? { ...state.marketCatalogTotal, ...catalogPage.totalsByMarket }
          : catalogPage?.total
          ? { ...state.marketCatalogTotal, [currentMarket]: catalogPage.total }
          : state.marketCatalogTotal,
      }));
      get().mergeQuotes(Object.values(quotesMap));
      if (version === session) {
        set({ user });
        get().reconnectStream();
      }
      const initial = selection === symbolRequest ? get().selectSymbol(defaultSymbol) : Promise.resolve();
      if (version === session && user) {
        const watchlist = await client.getWatchlist().catch(() => []);
        if (version === session) {
          set({ watchlist });
          syncSubscriptions();
          await get().refreshAccountData();
        }
      }
      await initial;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '初始化数据失败';
      set({ initialized: true, connectionStatus: 'disconnected' });
      get().pushToast({ kind: 'error', title: '行情服务连接异常', detail: msg });
    }
  },

  mergeQuotes: (list) => {
    if (list.length === 0) return;
    set((state) => {
      const nextQuotes = { ...state.quotes };
      const nextOrder = [...state.quoteOrder];
      for (const item of list) {
        if (!nextQuotes[item.symbol]) {
          nextOrder.push(item.symbol);
        }
        // 保留已有的较完整字段（如腾讯推送的港股真实市值/手数）
        const prev = nextQuotes[item.symbol];
        nextQuotes[item.symbol] = prev
          ? {
              ...prev,
              ...item,
              marketCap: item.marketCap > 0 ? item.marketCap : prev.marketCap,
              lotSize: item.market === 'HK' && prev.lotSize !== 100 ? prev.lotSize : item.lotSize,
            }
          : item;
      }
      return { quotes: nextQuotes, quoteOrder: nextOrder };
    });
  },

  reconnectStream: () => {
    const client = getDataClient();
    client.disconnectStream();
    client.connectStream({
      onStatusChange: (connectionStatus) => set({ connectionStatus }),
      onEvent: (ev) => {
        if (ev.type === 'index') {
          set((state) => ({
            indices: state.indices.map((item) =>
              item.symbol === ev.data.symbol
                ? {
                    ...item,
                    price: ev.data.price,
                    change: ev.data.change,
                    changePercent: ev.data.changePercent,
                    updatedAt: ev.data.updatedAt,
                  }
                : item
            ),
          }));
        } else if (ev.type === 'quote') {
          const { symbol, price, change, changePercent, high, low, volume, turnover, updatedAt } = ev.data;
          const prevQuote = get().quotes[symbol];
          if (!prevQuote) return;
          const flashDir: 'up' | 'down' | null =
            price > prevQuote.price ? 'up' : price < prevQuote.price ? 'down' : null;

          const updatedSpark =
            prevQuote.sparkline.length >= 30
              ? [...prevQuote.sparkline.slice(1), price]
              : prevQuote.sparkline.length > 0
              ? [...prevQuote.sparkline, price]
              : [prevQuote.prevClose, price];

          set((state) => {
            const nextQuotes = {
              ...state.quotes,
              [symbol]: {
                ...prevQuote,
                price,
                change,
                changePercent,
                high,
                low,
                volume,
                turnover,
                sparkline: updatedSpark,
                updatedAt,
              },
            };

            const nextBars = state.activeSymbol === symbol
              ? updateBars(state.klineBars, state.klineInterval, prevQuote, ev.data)
              : state.klineBars;

            // 同步实时更新对应持仓的浮盈，保证资产数字随行情跳动
            let nextPositions = state.positions;
            let nextPortfolio = state.portfolio;
            const posIdx = state.positions.findIndex((p) => p.symbol === symbol);
            if (posIdx !== -1 && state.portfolio) {
              nextPositions = state.positions.map((p) => {
                if (p.symbol !== symbol) return p;
                const marketValue = roundMoney(price * p.quantity, 2);
                const costBasis = p.avgCost * p.quantity;
                const unrealizedPnl = roundMoney(marketValue - costBasis, 2);
                const unrealizedPnlPercent = costBasis > 0 ? roundMoney((unrealizedPnl / costBasis) * 100, 2) : 0;
                // Preserve today's fills and fees already settled by the server.
                const todayPnl = roundMoney(p.todayPnl + marketValue - p.marketValue, 2);
                return {
                  ...p,
                  currentPrice: price,
                  marketValue,
                  unrealizedPnl,
                  unrealizedPnlPercent,
                  todayPnl,
                };
              });

              const rates = state.fxRates;
              let totalMvCny = 0;

              const mvByMarket = { CN: 0, US: 0, HK: 0 };
              for (const p of nextPositions) {
                mvByMarket[p.market] = roundMoney(mvByMarket[p.market] + p.marketValue, 2);
                totalMvCny += p.marketValue * rates[p.currency];
              }
              totalMvCny = roundMoney(totalMvCny, 2);

              const totalEquityCny = roundMoney(state.portfolio.totalCashCny + totalMvCny, 2);
              const totalPnlCny = roundMoney(totalEquityCny - state.portfolio.initialEquityCny, 2);
              const totalPnlPercent =
                state.portfolio.initialEquityCny > 0
                  ? roundMoney((totalPnlCny / state.portfolio.initialEquityCny) * 100, 2)
                  : 0;
              const prevEq = state.portfolio.totalEquityCny - state.portfolio.todayPnlCny;
              const todayPnlCny = roundMoney(totalEquityCny - prevEq, 2);
              const todayPnlPercent = prevEq > 0 ? roundMoney((todayPnlCny / prevEq) * 100, 2) : 0;

              nextPortfolio = {
                ...state.portfolio,
                totalMarketValueCny: totalMvCny,
                totalEquityCny,
                totalPnlCny,
                totalPnlPercent,
                todayPnlCny,
                todayPnlPercent,
                accounts: {
                  CN: { ...state.portfolio.accounts.CN, marketValue: mvByMarket.CN },
                  US: { ...state.portfolio.accounts.US, marketValue: mvByMarket.US },
                  HK: { ...state.portfolio.accounts.HK, marketValue: mvByMarket.HK },
                },
                updatedAt,
              };
            }

            return {
              quotes: nextQuotes,
              klineBars: nextBars,
              positions: nextPositions,
              portfolio: nextPortfolio,
              priceFlash: flashDir ? { ...state.priceFlash, [symbol]: flashDir } : state.priceFlash,
            };
          });

          if (symbol === get().activeSymbol) {
            if (prevQuote.status !== 'CLOSED' && Date.now() - lastBookCheck >= 4000) {
              void loadBook(symbol, true);
            }
            if (!get().klineLoading && Date.now() - lastBarCheck >= 30000 && client.mode === 'api') {
              void loadBars(true);
            }
          }
          if (get().user && Date.now() - lastAccountCheck >= 60000) {
            void get().refreshAccountData();
          }

          if (flashDir) {
            window.setTimeout(() => {
              set((s) => ({ priceFlash: { ...s.priceFlash, [symbol]: null } }));
            }, 680);
          }
        } else if (ev.type === 'order_filled') {
          if (get().activeTab !== 'history') get().pushToast({
            kind: 'success',
            title: `限价委托已成交`,
            detail: `${ev.data.side === 'BUY' ? '买入' : '卖出'} ${ev.data.symbol} ${ev.data.filledQuantity}股 @ ${ev.data.filledPrice.toFixed(2)}`,
          });
          get().refreshAccountData();
        }
      },
    });

    syncSubscriptions();
  },

  selectSymbol: async (symbol, switchToTrade = false) => {
    const request = ++symbolRequest;
    const prevState = get();
    const inferredMarket = prevState.quotes[symbol]?.market ?? inferMarketFromSymbol(symbol, prevState.activeMarket);
    saveActiveMarket(inferredMarket);
    set((state) => ({
      activeMarket: inferredMarket,
      lastSymbolByMarket: { ...state.lastSymbolByMarket, [inferredMarket]: symbol },
      activeSymbol: symbol,
      klineLoading: true,
      klineBars: [],
      orderBook: null,
      selectedLimitPrice: null,
      ...(switchToTrade ? { activeTab: 'trade' as NavTab } : {}),
    }));
    syncSubscriptions();
    const snapshot = getDataClient().getQuote(symbol).then(quote => {
      if (request === symbolRequest && quote.symbol === symbol) get().mergeQuotes([quote]);
    }).catch(() => {
      if (request === symbolRequest) get().pushToast({ kind: 'error', title: '最新报价暂不可用' });
    });
    await Promise.all([snapshot, loadBars(), loadBook(symbol)]);
  },

  setActiveMarket: async (market) => {
    const state = get();
    saveActiveMarket(market);
    set({ activeMarket: market });

    const pickTarget = (s: TerminalState): string | null => {
      const remembered = s.lastSymbolByMarket[market];
      if (remembered && s.quotes[remembered]?.market === market) return remembered;
      const fallbackDefault = MARKET_META[market].defaultSymbol;
      if (s.quotes[fallbackDefault]?.market === market) return fallbackDefault;
      return s.quoteOrder.find((sym) => s.quotes[sym]?.market === market) ?? null;
    };

    const needsFirstPage = state.marketCatalogPage[market] < 1;
    let target = pickTarget(get());
    if (!target) {
      await get().loadMoreMarketQuotes(market);
      if (get().activeMarket !== market) return;
      target = pickTarget(get()) ?? MARKET_META[market].defaultSymbol;
    } else if (needsFirstPage) {
      void get().loadMoreMarketQuotes(market);
    }

    if (target && target !== get().activeSymbol) {
      await get().selectSymbol(target);
    } else {
      syncSubscriptions();
    }

    if (get().user && get().activeMarket === market) {
      void get().setEquityRange(get().equityRange);
    }
  },

  loadMoreMarketQuotes: async (targetMarket) => {
    const market = targetMarket ?? get().activeMarket;
    if (get().marketCatalogLoading) return;
    const nextPage = (get().marketCatalogPage[market] || 0) + 1;
    const client = getDataClient();
    set({ marketCatalogLoading: true });
    try {
      const page = await client.getCatalog({
        market,
        sort: 'changePercent',
        order: 'desc',
        page: nextPage,
        pageSize: 50,
      });
      if (page.items.length > 0) {
        get().mergeQuotes(page.items);
      }
      set((s) => ({
        marketCatalogPage: { ...s.marketCatalogPage, [market]: nextPage },
        marketCatalogTotal: page.totalsByMarket
          ? { ...s.marketCatalogTotal, ...page.totalsByMarket }
          : { ...s.marketCatalogTotal, [market]: Math.max(s.marketCatalogTotal[market], page.total || page.items.length) },
      }));
    } catch {
      if (nextPage === 1) {
        try {
          const list = await client.getStocks({ market, limit: 50 });
          get().mergeQuotes(list);
        } catch {
          // keep local quotes
        }
      }
    } finally {
      set({ marketCatalogLoading: false });
    }
  },

  setKlineInterval: async (interval) => {
    set({ klineInterval: interval, klineLoading: true, klineBars: [] });
    await loadBars();
  },

  toggleWatchlist: async (symbol) => {
    const client = getDataClient();
    const version = session;
    const exists = get().watchlist.includes(symbol);
    try {
      const next = exists ? await client.removeWatchlist(symbol) : await client.addWatchlist(symbol);
      if (version !== session) return;
      set({ watchlist: next });
      syncSubscriptions();
      if (!exists) void loadMissingQuotes();
      get().pushToast({
        kind: 'info',
        title: exists ? `已从自选移除 ${symbol}` : `已加入自选 ${symbol}`,
      });
    } catch (err) {
      get().pushToast({
        kind: 'error',
        title: '自选更新失败',
        detail: err instanceof Error ? err.message : undefined,
      });
    }
  },

  refreshAccountData: async () => {
    if (!get().user) return;
    const version = session;
    const request = ++accountRequest;
    const curve = ++curveRequest;
    lastAccountCheck = Date.now();
    const client = getDataClient();
    try {
      const [overview, orders, trades, cashFlows] = await Promise.all([
        client.getEquityCurve(get().equityRange, get().activeMarket, true),
        client.getOrders(),
        client.getTrades(),
        client.getCashFlows(),
      ]);
      if (version !== session || request !== accountRequest) return;
      // The mock engine and older servers return only the curve.
      const [portfolio, positions, equityCurve] = Array.isArray(overview)
        ? await Promise.all([client.getPortfolioSummary(), client.getPositions(), overview])
        : [overview.portfolio, overview.positions, overview.equityCurve] as const;
      if (version !== session || request !== accountRequest) return;
      set({ portfolio, positions, orders, trades, cashFlows,
        ...(curve === curveRequest ? { equityCurve } : {}) });
      syncSubscriptions();
    } catch {
      if (version !== session || request !== accountRequest) return;
      get().pushToast({ kind: 'error', title: '账户刷新失败，当前数据可能已过期' });
    }
    await loadMissingQuotes();
  },

  setEquityRange: async (range) => {
    const version = session;
    const request = ++curveRequest;
    const market = get().activeMarket;
    set({ equityRange: range });
    try {
      const equityCurve = await getDataClient().getEquityCurve(range, market);
      if (session === version && request === curveRequest && get().activeMarket === market) {
        set({ equityCurve });
      }
    } catch {
      // Retain the previous series if the upstream is unavailable.
    }
  },

  submitOrder: async (req) => {
    const client = getDataClient();
    const version = session;
    const order = await client.placeOrder(req);
    if (version !== session) return order;
    await get().refreshAccountData();
    if (version !== session) return order;
    get().pushToast({
      kind: 'success',
      title: order.status === 'FILLED' ? '委托已即时成交' : '限价挂单已提交',
      detail: `${order.side === 'BUY' ? '买入' : '卖出'} ${order.name} ${order.quantity}股 @ ${(
        order.filledPrice ?? order.price
      ).toFixed(2)}`,
    });
    return order;
  },

  cancelOrder: async (orderId) => {
    const client = getDataClient();
    const version = session;
    const order = await client.cancelOrder(orderId);
    if (version !== session) return;
    await get().refreshAccountData();
    if (version !== session) return;
    get().pushToast({
      kind: 'info',
      title: '已撤销委托',
      detail: `${order.name} ${order.quantity}股 冻结资金/持仓已退回`,
    });
  },

  login: async (account, password) => {
    const client = getDataClient();
    const version = ++session;
    const res = await client.login({ account, password });
    await openAccount(res.user, version);
    if (version !== session) return;
    get().pushToast({ kind: 'success', title: `欢迎回来，${res.user.username}` });
  },

  register: async (username, email, password, capital) => {
    const client = getDataClient();
    const version = ++session;
    const res = await client.register({ username, email, password, ...capital });
    await openAccount(res.user, version);
    if (version !== session) return;
    get().pushToast({ kind: 'success', title: `账户创建成功`, detail: `各市场初始资金为 0，可随时充值交易` });
  },

  logout: () => {
    session++;
    getDataClient().clearToken();
    set({ ...emptyAccount, tradingMode: 'live', activeTab: 'trade' });
    get().reconnectStream();
    get().pushToast({ kind: 'info', title: '已退出当前账户' });
  },

  deposit: async (market, amount) => {
    const version = session;
    await getDataClient().deposit(market, amount);
    if (version !== session) return;
    await get().refreshAccountData();
    if (version === session) get().pushToast({ kind: 'success', title: '充值已到账' });
  },

  resetAccount: async () => {
    const version = session;
    await getDataClient().resetAccount({initialCashCny: 0, initialCashUsd: 0, initialCashHkd: 0});
    if (version !== session) return;
    await get().refreshAccountData();
    if (version !== session) return;
    get().pushToast({
      kind: 'success',
      title: '账户资金已重置',
      detail: '各市场资金已归零，可随时充值。',
    });
  },
}));
