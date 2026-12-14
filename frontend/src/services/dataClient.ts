import type {
  AuthResponse,
  Capital,
  CashFlowRecord,
  CatalogSortKey,
  ConnectionStatus,
  DataMode,
  EquityPoint,
  EquityRange,
  FxRates,
  KlineBar,
  KlineInterval,
  MarketIndex,
  MarketType,
  OrderBook,
  OrderRecord,
  OrderStatus,
  PlaceOrderRequest,
  PortfolioSummary,
  PositionItem,
  StockCatalogPage,
  StockQuote,
  TradeFill,
  UserProfile,
  WsInboundEvent,
} from '../types/domain';
import { LiveApiClient } from './liveClient';
import { MockEngineClient } from './mockEngine';

export type AccountOverview = {
  portfolio: PortfolioSummary;
  positions: PositionItem[];
  equityCurve: EquityPoint[];
};

export interface IDataClient {
  readonly mode: DataMode;

  // Auth
  getStoredToken(): string | null;
  clearToken(): void;
  register(payload: { username: string; email: string; password: string } & Capital): Promise<AuthResponse>;
  login(payload: { account: string; password: string }): Promise<AuthResponse>;
  getMe(): Promise<UserProfile | null>;
  resetAccount(capital: Capital): Promise<PortfolioSummary>;
  deposit(market: MarketType, amount: number): Promise<void>;

  // Market Data
  getIndices(): Promise<MarketIndex[]>;
  getFxRates(): Promise<FxRates>;
  getStocks(params?: {
    market?: MarketType | 'ALL';
    sort?: 'changePercent' | 'turnover' | 'volume';
    order?: 'asc' | 'desc';
    limit?: number;
  }): Promise<StockQuote[]>;
  getCatalog(params?: {
    market?: MarketType | 'ALL';
    sort?: CatalogSortKey;
    order?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
    highlights?: boolean;
  }): Promise<StockCatalogPage>;
  searchStocks(query: string, market?: MarketType | 'ALL'): Promise<StockQuote[]>;
  getQuote(symbol: string): Promise<StockQuote>;
  getKline(symbol: string, interval: KlineInterval, limit?: number): Promise<KlineBar[]>;
  getOrderBook(symbol: string): Promise<OrderBook>;

  // Trading & Orders
  placeOrder(req: PlaceOrderRequest): Promise<OrderRecord>;
  getOrders(params?: { status?: OrderStatus | 'ALL'; market?: MarketType | 'ALL' }): Promise<OrderRecord[]>;
  cancelOrder(orderId: string): Promise<OrderRecord>;
  getTrades(): Promise<TradeFill[]>;
  getCashFlows(): Promise<CashFlowRecord[]>;

  // Portfolio & Watchlist
  getPortfolioSummary(): Promise<PortfolioSummary>;
  getPositions(): Promise<PositionItem[]>;
  getEquityCurve(range: EquityRange, market?: MarketType | 'ALL'): Promise<EquityPoint[]>;
  getEquityCurve(range: EquityRange, market: MarketType | 'ALL', overview: true): Promise<EquityPoint[] | AccountOverview>;
  getWatchlist(): Promise<string[]>;
  addWatchlist(symbol: string): Promise<string[]>;
  removeWatchlist(symbol: string): Promise<string[]>;

  // Real-time stream
  connectStream(handlers: {
    onEvent: (ev: WsInboundEvent) => void;
    onStatusChange: (status: ConnectionStatus) => void;
  }): void;
  subscribe(symbols: string[]): void;
  unsubscribe(symbols: string[]): void;
  disconnectStream(): void;
}

export function getConfiguredDataMode(): DataMode {
  const raw = (import.meta.env.VITE_DATA_MODE || 'mock').toString().toLowerCase();
  return raw === 'api' ? 'api' : 'mock';
}

let singletonClient: IDataClient | null = null;

export function getDataClient(): IDataClient {
  if (!singletonClient) {
    const mode = getConfiguredDataMode();
    singletonClient = mode === 'api' ? new LiveApiClient() : new MockEngineClient();
  }
  return singletonClient;
}
