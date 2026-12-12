export type MarketType = 'CN' | 'US' | 'HK';
export type CurrencyType = 'CNY' | 'USD' | 'HKD';
export type MarketStatus = 'OPEN' | 'PRE' | 'POST' | 'CLOSED';
export type OrderSide = 'BUY' | 'SELL';
export type OrderType = 'MARKET' | 'LIMIT';
export type OrderStatus = 'PENDING' | 'FILLED' | 'CANCELLED' | 'REJECTED';
export type KlineInterval = '1m' | '5m' | '15m' | '1h' | '1d' | '1w';
export type EquityRange = '7D' | '1M' | '3M' | 'ALL';
export type DataMode = 'mock' | 'api';
export type ConnectionStatus = 'connected' | 'connecting' | 'disconnected';
export type ColorScheme = 'cn' | 'intl'; // cn: 红涨绿跌, intl: 绿涨红跌

export interface UserProfile {
  id: string;
  username: string;
  email: string;
  createdAt: string;
  isDemo?: boolean;
}

export interface AuthResponse {
  accessToken: string;
  user: UserProfile;
}

export interface MarketIndex {
  symbol: string;
  name: string;
  market: MarketType;
  price: number;
  change: number;
  changePercent: number;
  status: MarketStatus;
  updatedAt: string;
}

export interface FxRates {
  CNY: number;
  USD: number;
  HKD: number;
  updatedAt: string;
}

export interface StockQuote {
  symbol: string;
  code: string;
  name: string;
  enName: string;
  market: MarketType;
  currency: CurrencyType;
  sector: string;
  price: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  change: number;
  changePercent: number;
  volume: number;
  turnover: number;
  marketCap: number;
  peRatio: number;
  lotSize: number;
  priceLimitPct: number | null; // null = 无涨跌幅限制
  tPlus: 0 | 1;
  status: MarketStatus;
  sparkline: number[];
  updatedAt: string;
}

export type CatalogSortKey = 'turnover' | 'changePercent' | 'volume' | 'marketCap' | 'price';

export interface MarketHighlights {
  gainers: StockQuote[];
  losers: StockQuote[];
  active: StockQuote[];
}

export interface StockCatalogPage {
  market: MarketType | 'ALL';
  page: number;
  pageSize: number;
  total: number;
  totalsByMarket: Record<MarketType, number>;
  items: StockQuote[];
  highlights?: MarketHighlights | null;
}

export interface KlineBar {
  time: number; // Unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface OrderBookLevel {
  price: number;
  volume: number;
  volumeAvailable?: boolean;
}

export interface RecentTrade {
  id: string;
  time: string;
  price: number;
  volume: number;
  side: OrderSide;
}

export interface OrderBook {
  symbol: string;
  asks: OrderBookLevel[]; // 卖五到卖一或卖一到卖五，前端统一排序展示
  bids: OrderBookLevel[];
  recentTrades: RecentTrade[];
  updatedAt: string;
}

export interface PlaceOrderRequest {
  symbol: string;
  side: OrderSide;
  orderType: OrderType;
  price?: number;
  quantity: number;
}

export interface OrderRecord {
  id: string;
  symbol: string;
  name: string;
  market: MarketType;
  currency: CurrencyType;
  side: OrderSide;
  orderType: OrderType;
  price: number; // 委托价（市价单为成交均价或下单参考价）
  filledPrice: number | null;
  quantity: number;
  filledQuantity: number;
  fee: number;
  status: OrderStatus;
  rejectReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TradeFill {
  id: string;
  orderId: string;
  symbol: string;
  name: string;
  market: MarketType;
  currency: CurrencyType;
  side: OrderSide;
  price: number;
  quantity: number;
  amount: number;
  fee: number;
  executedAt: string;
}

export interface Capital {
  initialCashCny: number;
  initialCashUsd: number;
  initialCashHkd: number;
}

export interface CashFlowRecord {
  id: string;
  currency: CurrencyType;
  type: 'INIT' | 'BUY' | 'SELL' | 'FEE' | 'FREEZE' | 'UNFREEZE' | 'RESET' | 'DEPOSIT';
  amount: number; // 正数流入，负数流出
  balanceAfter: number;
  symbol?: string;
  description: string;
  createdAt: string;
}

export interface MarketCashBalance {
  currency: CurrencyType;
  market: MarketType;
  available: number;
  frozen: number;
  marketValue: number;
  initialCapital: number;
}

export interface PortfolioSummary {
  baseCurrency: 'CNY';
  totalEquityCny: number;
  totalCashCny: number;
  totalMarketValueCny: number;
  initialEquityCny: number;
  totalPnlCny: number;
  totalPnlPercent: number;
  todayPnlCny: number;
  todayPnlPercent: number;
  accounts: Record<MarketType, MarketCashBalance>;
  updatedAt: string;
}

export interface PositionItem {
  symbol: string;
  name: string;
  market: MarketType;
  currency: CurrencyType;
  quantity: number;
  availableQuantity: number; // A 股 T+1 当日买入不可卖
  frozenQuantity: number; // 卖出限价挂单冻结
  avgCost: number;
  currentPrice: number;
  marketValue: number;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  todayPnl: number;
  weightPercent: number;
}

export interface EquityPoint {
  date: string;
  portfolioValue: number;
  portfolioReturnPct: number;
  benchmarkReturnPct: number;
}

export interface QuoteTickEvent {
  type: 'quote';
  data: {
    symbol: string;
    price: number;
    change: number;
    changePercent: number;
    high: number;
    low: number;
    volume: number;
    turnover: number;
    updatedAt: string;
  };
}

export interface IndexTickEvent {
  type: 'index';
  data: {
    symbol: string;
    price: number;
    change: number;
    changePercent: number;
    updatedAt: string;
  };
}

export interface OrderFilledEvent {
  type: 'order_filled';
  data: {
    orderId: string;
    symbol: string;
    side: OrderSide;
    filledPrice: number;
    filledQuantity: number;
  };
}

export type WsInboundEvent = QuoteTickEvent | IndexTickEvent | OrderFilledEvent;
