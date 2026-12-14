import type {
  AuthResponse,
  Capital,
  CashFlowRecord,
  CatalogSortKey,
  ConnectionStatus,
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
import type { AccountOverview, IDataClient } from './dataClient';

const TOKEN_KEY = 'quantsim_access_token';

/**
 * 真实 FastAPI 后端适配器：
 * 严格遵循 docs/API_CONTRACT.md，在 VITE_DATA_MODE=api 时自动启用。
 */
export class LiveApiClient implements IDataClient {
  readonly mode = 'api' as const;

  private apiBase: string;
  private wsBase: string;
  private ws: WebSocket | null = null;
  private subscribedSymbols = new Set<string>();
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private streamHandlers: {
    onEvent: (ev: WsInboundEvent) => void;
    onStatusChange: (status: ConnectionStatus) => void;
  } | null = null;
  private intentionallyClosed = false;
  private authVersion = 0;

  constructor() {
    // Another tab may log into a different account on this origin.
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', event => {
        if (event.key === TOKEN_KEY || event.key === null) window.location.reload();
      });
    }
    const envApi = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
    const envWs = (import.meta.env.VITE_WS_BASE_URL || '').replace(/\/$/, '');
    this.apiBase = envApi;
    if (envWs) {
      this.wsBase = envWs;
    } else if (typeof window !== 'undefined') {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      this.wsBase = `${proto}//${window.location.host}`;
    } else {
      this.wsBase = 'ws://127.0.0.1:8000';
    }
  }

  getStoredToken(): string | null {
    return localStorage.getItem(TOKEN_KEY);
  }

  private setToken(token: string) {
    localStorage.setItem(TOKEN_KEY, token);
  }

  clearToken(): void {
    this.authVersion++;
    localStorage.removeItem(TOKEN_KEY);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = this.getStoredToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(`${this.apiBase}${path}`, {
      ...init,
      headers,
    });

    if (!res.ok) {
      let msg = `请求失败 (${res.status})`;
      try {
        const body = await res.json();
        msg = body?.error?.message || body?.detail || msg;
      } catch {
        // ignore JSON parse error
      }
      throw new Error(msg);
    }

    if (res.status === 204) {
      return undefined as T;
    }
    return (await res.json()) as T;
  }

  // Auth
  async register(payload: { username: string; email: string; password: string } & Capital): Promise<AuthResponse> {
    const version = ++this.authVersion;
    const res = await this.request<AuthResponse>('/api/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (version === this.authVersion) this.setToken(res.accessToken);
    return res;
  }

  async login(payload: { account: string; password: string }): Promise<AuthResponse> {
    const version = ++this.authVersion;
    const res = await this.request<AuthResponse>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (version === this.authVersion) this.setToken(res.accessToken);
    return res;
  }

  async getMe(): Promise<UserProfile | null> {
    const token = this.getStoredToken();
    const version = this.authVersion;
    if (!token) return null;
    try {
      return await this.request<UserProfile>('/api/v1/auth/me');
    } catch {
      if (version === this.authVersion && this.getStoredToken() === token) this.clearToken();
      return null;
    }
  }

  async deposit(market: MarketType, amount: number) {
    await this.request('/api/v1/portfolio/deposit', { method: 'POST', body: JSON.stringify({ market, amount }) });
  }

  replay<T>(id = '', body?: object, deltaFrom?: string): Promise<T> {
    const suffix = deltaFrom ? '?deltaFrom=' + encodeURIComponent(deltaFrom) : '';
    return this.request('/api/v1/replays' + (id ? '/' + encodeURIComponent(id) : '') + suffix,
      body ? { method: 'POST', body: JSON.stringify(body) } : {});
  }

  deleteReplay(id: string): Promise<void> {
    return this.request('/api/v1/replays/' + encodeURIComponent(id), { method: 'DELETE' });
  }

  expandReplay<T>(id: string, params: {query?: string; symbols?: string[]; page?:number}): Promise<T> {
    return this.request('/api/v1/replays/' + encodeURIComponent(id) + '/symbols',
      {method: 'POST', body: JSON.stringify(params)});
  }

  replayBars(id: string, symbol: string, interval: KlineInterval): Promise<KlineBar[]> {
    return this.request('/api/v1/replays/' + encodeURIComponent(id) + '/bars?' + new URLSearchParams({symbol, interval}));
  }

  replayCatalog(
    id: string,
    params: {
      market?: MarketType | 'ALL';
      sort?: CatalogSortKey;
      order?: 'asc' | 'desc';
      page?: number;
      pageSize?: number;
      highlights?: boolean;
      q?: string;
    } = {}
  ): Promise<StockCatalogPage> {
    const qs = new URLSearchParams();
    if (params.market) qs.set('market', params.market);
    if (params.sort) qs.set('sort', params.sort);
    if (params.order) qs.set('order', params.order);
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.highlights) qs.set('highlights', 'true');
    if (params.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<StockCatalogPage>('/api/v1/replays/' + encodeURIComponent(id) + '/catalog' + suffix);
  }

  historyStoreStats(): Promise<
    Record<MarketType, { symbols: number; bars: number; minDate: string; maxDate: string }>
  > {
    return this.request('/api/v1/history-store/stats');
  }

  async resetAccount(capital: Capital): Promise<PortfolioSummary> {
    return this.request<PortfolioSummary>('/api/v1/auth/reset-account', {
      method: 'POST',
      body: JSON.stringify(capital),
    });
  }

  // Market Data
  async getIndices(): Promise<MarketIndex[]> {
    return this.request<MarketIndex[]>('/api/v1/markets/indices');
  }

  async getFxRates(): Promise<FxRates> {
    return this.request<FxRates>('/api/v1/markets/fx-rates');
  }

  async getStocks(params?: {
    market?: MarketType | 'ALL';
    sort?: 'changePercent' | 'turnover' | 'volume';
    order?: 'asc' | 'desc';
    limit?: number;
  }): Promise<StockQuote[]> {
    const qs = new URLSearchParams();
    if (params?.market) qs.set('market', params.market);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.order) qs.set('order', params.order);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<StockQuote[]>(`/api/v1/stocks${suffix}`);
  }

  async getCatalog(params?: {
    market?: MarketType | 'ALL';
    sort?: CatalogSortKey;
    order?: 'asc' | 'desc';
    page?: number;
    pageSize?: number;
    highlights?: boolean;
  }): Promise<StockCatalogPage> {
    const qs = new URLSearchParams();
    if (params?.market) qs.set('market', params.market);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.order) qs.set('order', params.order);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params?.highlights) qs.set('highlights', 'true');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<StockCatalogPage>(`/api/v1/stocks/catalog${suffix}`);
  }

  async searchStocks(query: string, market: MarketType | 'ALL' = 'ALL'): Promise<StockQuote[]> {
    const qs = new URLSearchParams({ q: query, market });
    return this.request<StockQuote[]>(`/api/v1/stocks/search?${qs.toString()}`);
  }

  async getQuote(symbol: string): Promise<StockQuote> {
    return this.request<StockQuote>(`/api/v1/stocks/${encodeURIComponent(symbol)}/quote`);
  }

  async getKline(symbol: string, interval: KlineInterval, limit = 1500): Promise<KlineBar[]> {
    const qs = new URLSearchParams({ interval, limit: String(limit) });
    return this.request<KlineBar[]>(`/api/v1/stocks/${encodeURIComponent(symbol)}/kline?${qs.toString()}`);
  }

  async getOrderBook(symbol: string): Promise<OrderBook> {
    return this.request<OrderBook>(`/api/v1/stocks/${encodeURIComponent(symbol)}/orderbook`);
  }

  // Trading & Orders
  async placeOrder(req: PlaceOrderRequest): Promise<OrderRecord> {
    return this.request<OrderRecord>('/api/v1/orders', {
      method: 'POST',
      body: JSON.stringify(req),
    });
  }

  async getOrders(params?: { status?: OrderStatus | 'ALL'; market?: MarketType | 'ALL' }): Promise<OrderRecord[]> {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.market) qs.set('market', params.market);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.request<OrderRecord[]>(`/api/v1/orders${suffix}`);
  }

  async cancelOrder(orderId: string): Promise<OrderRecord> {
    return this.request<OrderRecord>(`/api/v1/orders/${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
    });
  }

  async getTrades(): Promise<TradeFill[]> {
    return this.request<TradeFill[]>('/api/v1/trades');
  }

  async getCashFlows(): Promise<CashFlowRecord[]> {
    return this.request<CashFlowRecord[]>('/api/v1/cash-flows');
  }

  // Portfolio & Watchlist
  async getPortfolioSummary(): Promise<PortfolioSummary> {
    return this.request<PortfolioSummary>('/api/v1/portfolio/summary');
  }

  async getPositions(): Promise<PositionItem[]> {
    return this.request<PositionItem[]>('/api/v1/portfolio/positions');
  }

  getEquityCurve(range: EquityRange, market?: MarketType | 'ALL'): Promise<EquityPoint[]>;
  getEquityCurve(range: EquityRange, market: MarketType | 'ALL', overview: true): Promise<EquityPoint[] | AccountOverview>;
  async getEquityCurve(range: EquityRange, market?: MarketType | 'ALL', overview = false) {
    const qs = new URLSearchParams({ range });
    if (market) qs.set('market', market);
    if (overview) qs.set('overview', 'true');
    return this.request<EquityPoint[] | AccountOverview>(`/api/v1/portfolio/equity-curve?${qs.toString()}`);
  }

  async getWatchlist(): Promise<string[]> {
    const res = await this.request<{ symbols: string[] }>('/api/v1/watchlist');
    return res.symbols;
  }

  async addWatchlist(symbol: string): Promise<string[]> {
    const res = await this.request<{ symbols: string[] }>(`/api/v1/watchlist/${encodeURIComponent(symbol)}`, {
      method: 'POST',
    });
    return res.symbols;
  }

  async removeWatchlist(symbol: string): Promise<string[]> {
    const res = await this.request<{ symbols: string[] }>(`/api/v1/watchlist/${encodeURIComponent(symbol)}`, {
      method: 'DELETE',
    });
    return res.symbols;
  }

  // Real-time WebSocket stream
  connectStream(handlers: {
    onEvent: (ev: WsInboundEvent) => void;
    onStatusChange: (status: ConnectionStatus) => void;
  }): void {
    this.streamHandlers = handlers;
    this.intentionallyClosed = false;
    this.openSocket();
  }

  private openSocket() {
    if (!this.streamHandlers) return;
    this.streamHandlers.onStatusChange('connecting');

    const token = this.getStoredToken();
    const url = `${this.wsBase}/ws/quotes${token ? `?token=${encodeURIComponent(token)}` : ''}`;

    try {
      this.ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    const socket = this.ws;
    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.reconnectAttempts = 0;
      this.streamHandlers?.onStatusChange('connected');
      if (this.subscribedSymbols.size > 0) {
        this.sendRaw({ type: 'subscribe', symbols: Array.from(this.subscribedSymbols) });
      }
      this.startHeartbeat();
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'quote' || msg.type === 'index' || msg.type === 'order_filled') {
          this.streamHandlers?.onEvent(msg as WsInboundEvent);
        }
      } catch {
        // ignore malformed frames
      }
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopHeartbeat();
      this.streamHandlers?.onStatusChange('disconnected');
      if (!this.intentionallyClosed) {
        this.scheduleReconnect();
      }
    };

    socket.onerror = () => {
      socket.close();
    };
  }

  private sendRaw(payload: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      this.sendRaw({ type: 'ping', ts: Date.now() });
    }, 20000);
  }

  private stopHeartbeat() {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer !== null) return;
    const delay = Math.min(15000, 1000 * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionallyClosed) {
        this.openSocket();
      }
    }, delay);
  }

  subscribe(symbols: string[]): void {
    const added: string[] = [];
    for (const s of symbols) {
      if (!this.subscribedSymbols.has(s)) {
        this.subscribedSymbols.add(s);
        added.push(s);
      }
    }
    if (added.length > 0) {
      this.sendRaw({ type: 'subscribe', symbols: added });
    }
  }

  unsubscribe(symbols: string[]): void {
    const removed: string[] = [];
    for (const s of symbols) {
      if (this.subscribedSymbols.delete(s)) {
        removed.push(s);
      }
    }
    if (removed.length > 0) {
      this.sendRaw({ type: 'unsubscribe', symbols: removed });
    }
  }

  disconnectStream(): void {
    this.intentionallyClosed = true;
    this.stopHeartbeat();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const previous = this.ws;
    this.ws = null;
    previous?.close();
  }
}
