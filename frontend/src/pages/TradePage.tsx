import { Loader2, Search, Star, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CandlestickChart } from '../components/CandlestickChart';
import { OrderBookPanel } from '../components/OrderBookPanel';
import { OrderTicket } from '../components/OrderTicket';
import { useTerminalStore } from '../store/terminalView';
import type { StockQuote } from '../types/domain';
import {
  formatCompactVolume,
  formatDateTimeShort,
  formatMarketCap,
  formatMoney,
  formatPrice,
  formatSignedNumber,
  formatSignedPercent,
  MARKET_META,
  STATUS_META,
} from '../utils/finance';

export function TradePage() {
  const {
    activeMarket,
    marketCatalogTotal,
    marketCatalogLoading,
    loadMoreMarketQuotes,
    quotes,
    directory,
    historyMode,
    quoteOrder,
    priceFlash,
    activeSymbol,
    selectSymbol,
    watchlist,
    toggleWatchlist,
    positions,
    orders,
    trades,
    cancelOrder,
    mergeQuotes,
  } = useTerminalStore();

  const [listFilter, setListFilter] = useState<'WATCH' | 'ALL' | 'GAINERS' | 'ACTIVE'>('ALL');
  const [quickFilterText, setQuickFilterText] = useState('');
  const [remoteMatches, setRemoteMatches] = useState<StockQuote[] | null>(null);
  const [remoteSearching, setRemoteSearching] = useState(false);
  const [bottomTab, setBottomTab] = useState<'positions' | 'pending' | 'trades'>('positions');

  const marketMeta = MARKET_META[activeMarket];

  // 切换市场时清空左侧搜索框，防止跨市场残留搜索结果
  useEffect(() => {
    setQuickFilterText('');
    setRemoteMatches(null);
    setRemoteSearching(false);
  }, [activeMarket]);

  // 左侧筛选框输入关键词时仅搜索当前市场
  useEffect(() => {
    const trimmed = quickFilterText.trim();
    if (!trimmed || listFilter === 'WATCH') {
      setRemoteMatches(null);
      setRemoteSearching(false);
      return;
    }
    let cancelled = false;
    setRemoteSearching(true);
    const timer = window.setTimeout(() => {
      directory
        .searchStocks(trimmed, activeMarket)
        .then((list) => {
          if (cancelled) return;
          const scoped = list.filter((item) => item.market === activeMarket);
          setRemoteMatches(scoped);
          mergeQuotes(scoped);
        })
        .catch(() => {
          if (!cancelled) setRemoteMatches(null);
        })
        .finally(() => {
          if (!cancelled) setRemoteSearching(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [quickFilterText, listFilter, activeMarket, mergeQuotes, directory]);

  const activeQuote =
    quotes[activeSymbol]?.market === activeMarket
      ? quotes[activeSymbol]
      : quotes[quoteOrder.find((sym) => quotes[sym]?.market === activeMarket) ?? ''];

  const localSidebarSymbols = quoteOrder
    .filter((sym) => {
      const q = quotes[sym];
      if (!q || q.market !== activeMarket) return false;
      if (listFilter === 'WATCH' && !watchlist.includes(sym)) return false;
      if (quickFilterText.trim()) {
        const kw = quickFilterText.trim().toLowerCase();
        return (
          q.symbol.toLowerCase().includes(kw) ||
          q.name.toLowerCase().includes(kw) ||
          q.enName.toLowerCase().includes(kw)
        );
      }
      return true;
    })
    .sort((a, b) => {
      if (listFilter === 'GAINERS') {
        return (quotes[b]?.changePercent ?? 0) - (quotes[a]?.changePercent ?? 0);
      }
      if (listFilter === 'ACTIVE') {
        return (quotes[b]?.turnover ?? 0) - (quotes[a]?.turnover ?? 0);
      }
      return 0;
    });

  const sidebarSymbols =
    remoteMatches !== null && quickFilterText.trim()
      ? remoteMatches.map((item) => item.symbol).filter((sym) => quotes[sym]?.market === activeMarket)
      : localSidebarSymbols;

  if (!activeQuote) {
    return (
      <div className="p-8 text-center text-sm text-[var(--text-muted)]">
        {historyMode ? `正在加载${marketMeta.label}历史行情…` : `正在加载${marketMeta.label}实时行情终端...`}
      </div>
    );
  }

  const isUp = activeQuote.change >= 0;
  const activeMeta = MARKET_META[activeQuote.market];
  const statusMeta = STATUS_META[activeQuote.status];
  const isWatched = watchlist.includes(activeQuote.symbol);
  const marketPositions = positions.filter((p) => p.market === activeMarket);
  const pendingOrders = orders.filter((o) => o.status === 'PENDING' && o.market === activeMarket);
  const marketTrades = trades.filter((t) => t.market === activeMarket);
  const isHistory = Boolean(historyMode);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[244px_minmax(0,1fr)_308px] flex-1 bg-[var(--bg-surface)]">
      {/* LEFT: High-Density Watchlist / Multi-Market Selector */}
      <aside className="bg-[var(--bg-surface)] flex flex-col overflow-hidden lg:sticky lg:top-12 lg:h-[calc(100vh-48px)] lg:border-r lg:border-[var(--border-subtle)]">
        <div className="p-2 border-b border-[var(--border-subtle)] space-y-2">
          <div className="flex items-center gap-0.5 p-0.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] overflow-x-auto no-scrollbar">
            {(
              [
                { id: 'WATCH', label: '自选' },
                { id: 'ALL', label: '全部' },
                { id: 'GAINERS', label: '涨幅' },
                { id: 'ACTIVE', label: '活跃' },
              ] as const
            ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setListFilter(tab.id)}
                  className={`flex-1 px-1.5 py-1 rounded text-[11px] font-semibold shrink-0 cursor-pointer transition-colors ${
                    listFilter === tab.id
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
          </div>

          <div className="flex items-center gap-1.5 h-7 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] focus-within:border-[var(--accent)]">
            {remoteSearching ? (
              <Loader2 className="w-3 h-3 text-[var(--accent)] animate-spin shrink-0" />
            ) : (
              <Search className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
            )}
            <input
              value={quickFilterText}
              onChange={(e) => setQuickFilterText(e.target.value)}
              placeholder={historyMode ? `搜 ${marketMeta.label} 历史代码 / 名称…` : `搜 ${marketMeta.label} 代码 / 名称...`}
              className="flex-1 bg-transparent text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none min-w-0"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {sidebarSymbols.length === 0 ? (
            <div className="p-6 text-center text-[11px] text-[var(--text-muted)]">
              {listFilter === 'WATCH' ? `暂无${marketMeta.label}自选股` : `暂无匹配${marketMeta.label}标的`}
            </div>
          ) : (
            sidebarSymbols.map((sym) => {
              const q = quotes[sym];
              const qUp = q.change >= 0;
              const selected = sym === activeQuote.symbol;
              const flash = priceFlash[sym];
              const meta = MARKET_META[q.market];

              return (
                <button
                  key={sym}
                  onClick={() => selectSymbol(sym)}
                  className={`w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors border-l-2 ${
                    selected
                      ? isHistory
                        ? 'bg-[var(--amber-soft)] border-l-[var(--amber)]'
                        : 'bg-[var(--accent-soft)] border-l-[var(--accent)]'
                      : 'border-l-transparent hover:bg-[var(--bg-subtle)]'
                  } ${flash === 'up' ? 'flash-up' : flash === 'down' ? 'flash-down' : ''}`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)] truncate">{q.name}</div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span
                        className="text-[9px] font-bold px-1 py-0.2 rounded"
                        style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                      >
                        {meta.shortLabel}
                      </span>
                      <span className="text-[10px] font-mono-num text-[var(--text-muted)]">{q.code}</span>
                    </div>
                  </div>

                  <div className="text-right font-mono-num shrink-0">
                    <div className={`text-xs font-bold ${qUp ? 'text-up' : 'text-down'}`}>
                      {formatPrice(q.price, q.market)}
                    </div>
                    <div
                      className={`inline-block mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-bold ${
                        qUp ? 'text-up bg-up-soft' : 'text-down bg-down-soft'
                      }`}
                    >
                      {formatSignedPercent(q.changePercent)}
                    </div>
                  </div>
                </button>
              );
            })
          )}

          {listFilter !== 'WATCH' && !quickFilterText.trim() && (
            <div className="p-2.5 text-center border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60">
              <div className="text-[10.5px] font-mono-num text-[var(--text-muted)] mb-1.5">
                已加载 {sidebarSymbols.length}
                {marketCatalogTotal[activeMarket] > sidebarSymbols.length
                  ? ` / ${marketCatalogTotal[activeMarket].toLocaleString()} 只`
                  : ' 只'}
              </div>
              {(marketCatalogTotal[activeMarket] > sidebarSymbols.length || historyMode) && (
                <button
                  type="button"
                  disabled={marketCatalogLoading}
                  onClick={() => void loadMoreMarketQuotes(activeMarket)}
                  className="w-full py-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {marketCatalogLoading ? '加载中…' : `加载更多${marketMeta.label}`}
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* CENTER: Quote Header Strip + Candlestick Chart + Bottom Positions/Orders Dock */}
      <section className="bg-[var(--bg-surface)] flex flex-col min-w-0">
        {/* Stock Header KPI Strip */}
        <div
          className={`px-3.5 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 ${
            priceFlash[activeQuote.symbol] === 'up'
              ? 'flash-up'
              : priceFlash[activeQuote.symbol] === 'down'
              ? 'flash-down'
              : ''
          }`}
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <div>
              <div className="flex items-center gap-1.5">
                <h1 className="text-[15px] font-bold tracking-tight text-[var(--text-primary)]">{activeQuote.name}</h1>
                <span className="text-xs font-mono-num text-[var(--text-muted)]">{activeQuote.symbol}</span>
                <span
                  className="text-[10px] font-bold px-1.5 py-0.5 rounded"
                  style={{ backgroundColor: activeMeta.badgeBg, color: activeMeta.badgeText }}
                >
                  {activeMeta.label}
                </span>
                <button
                  onClick={() => toggleWatchlist(activeQuote.symbol)}
                  className={`p-1 rounded hover:bg-[var(--bg-subtle)] cursor-pointer ${
                    isWatched ? 'text-amber-400' : 'text-[var(--text-muted)]'
                  }`}
                  title={isWatched ? '移出自选' : '加入自选'}
                >
                  <Star className="w-3.5 h-3.5" fill={isWatched ? 'currentColor' : 'none'} />
                </button>
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-[var(--text-muted)]">
                <span className="flex items-center gap-1">
                  <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                  {historyMode ? (activeQuote.status === 'OPEN' ? '历史可交易' : '该时刻无成交') : statusMeta.label}
                </span>
                <span>·</span>
                <span>{activeQuote.sector || activeMeta.label}</span>
                <span>·</span>
                <span>{activeMeta.tRule}</span>
              </div>
            </div>

            <div className="h-8 w-px bg-[var(--border-subtle)] hidden sm:block" />

            <div className="font-mono-num">
              <div className={`text-[22px] font-bold leading-none tracking-tight ${isUp ? 'text-up' : 'text-down'}`}>
                {formatPrice(activeQuote.price, activeQuote.market)}
              </div>
              <div className={`text-[11.5px] font-semibold mt-1 flex items-center gap-1.5 ${isUp ? 'text-up' : 'text-down'}`}>
                <span>{formatSignedNumber(activeQuote.change)}</span>
                <span>({formatSignedPercent(activeQuote.changePercent)})</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-x-4 gap-y-1 text-[11px] font-mono-num">
            <div>
              <div className="text-[10px] text-[var(--text-muted)] font-sans">今开</div>
              <div className="text-[var(--text-primary)] font-semibold">{formatPrice(activeQuote.open, activeQuote.market)}</div>
            </div>
            <div>
              <div className="text-[10px] text-[var(--text-muted)] font-sans">昨收</div>
              <div className="text-[var(--text-primary)] font-semibold">{formatPrice(activeQuote.prevClose, activeQuote.market)}</div>
            </div>
            <div>
              <div className="text-[10px] text-[var(--text-muted)] font-sans">最高</div>
              <div className="text-up font-semibold">{formatPrice(activeQuote.high, activeQuote.market)}</div>
            </div>
            <div>
              <div className="text-[10px] text-[var(--text-muted)] font-sans">最低</div>
              <div className="text-down font-semibold">{formatPrice(activeQuote.low, activeQuote.market)}</div>
            </div>
            <div>
              <div className="text-[10px] text-[var(--text-muted)] font-sans">成交量</div>
              <div className="text-[var(--text-secondary)] font-semibold">
                {formatCompactVolume(activeQuote.volume, activeQuote.market)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[var(--text-muted)] font-sans">总市值 / PE</div>
              <div className="text-[var(--text-secondary)] font-semibold">
                {formatMarketCap(activeQuote.marketCap, activeQuote.currency)} · {activeQuote.peRatio > 0 ? activeQuote.peRatio.toFixed(1) : '--'}
              </div>
            </div>
          </div>
        </div>

        {/* TradingView Candlestick Chart */}
        <CandlestickChart quote={activeQuote} />

        {/* Bottom Dock: Positions / Pending Orders / Recent Fills */}
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col">
          <div className="flex items-center gap-1 px-3 h-9 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
            <button
              onClick={() => setBottomTab('positions')}
              className={`px-2.5 py-1 rounded text-[11.5px] font-semibold cursor-pointer transition-colors ${
                bottomTab === 'positions'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {marketMeta.label}持仓 ({marketPositions.length})
            </button>
            <button
              onClick={() => setBottomTab('pending')}
              className={`px-2.5 py-1 rounded text-[11.5px] font-semibold cursor-pointer transition-colors ${
                bottomTab === 'pending'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              当前挂单 ({pendingOrders.length})
            </button>
            <button
              onClick={() => setBottomTab('trades')}
              className={`px-2.5 py-1 rounded text-[11.5px] font-semibold cursor-pointer transition-colors ${
                bottomTab === 'trades'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              最近成交 ({marketTrades.length})
            </button>
          </div>

          <div className="overflow-x-auto max-h-52 overflow-y-auto">
            {bottomTab === 'positions' && (
              <table className="w-full text-[11.5px]">
                <thead className="text-[10.5px] text-[var(--text-muted)] bg-[var(--bg-elevated)] sticky top-0 border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="text-left font-medium py-1.5 px-3">标的</th>
                    <th className="text-right font-medium py-1.5 px-3">持仓 / 可卖</th>
                    <th className="text-right font-medium py-1.5 px-3">成本均价</th>
                    <th className="text-right font-medium py-1.5 px-3">最新价</th>
                    <th className="text-right font-medium py-1.5 px-3">持仓市值</th>
                    <th className="text-right font-medium py-1.5 px-3">浮动盈亏</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] font-mono-num">
                  {marketPositions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center font-sans text-[var(--text-muted)]">
                        暂无{marketMeta.label}持仓，可在右侧面板委托买入第一只{marketMeta.label}股票
                      </td>
                    </tr>
                  ) : (
                    marketPositions.map((pos) => {
                      const pnlUp = pos.unrealizedPnl >= 0;
                      const locked = pos.quantity - pos.availableQuantity;
                      return (
                        <tr
                          key={pos.symbol}
                          onClick={() => selectSymbol(pos.symbol)}
                          className="hover:bg-[var(--bg-subtle)] cursor-pointer"
                        >
                          <td className="py-2 px-3 font-sans">
                            <span className="font-semibold text-[var(--text-primary)]">{pos.name}</span>
                            <span className="ml-1.5 text-[10px] font-mono-num text-[var(--text-muted)]">
                              {pos.symbol}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right text-[var(--text-primary)]">
                            {pos.quantity.toLocaleString()} /{' '}
                            <span className="text-[var(--text-secondary)]">{pos.availableQuantity.toLocaleString()}</span>
                            {locked > 0 && (
                              <span className="ml-1 text-[10px] text-[var(--amber)] font-sans">
                                冻{locked.toLocaleString()}
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right text-[var(--text-secondary)]">
                            {formatPrice(pos.avgCost, pos.market)}
                          </td>
                          <td className="py-2 px-3 text-right font-semibold text-[var(--text-primary)]">
                            {formatPrice(pos.currentPrice, pos.market)}
                          </td>
                          <td className="py-2 px-3 text-right text-[var(--text-primary)]">
                            {formatMoney(pos.marketValue, pos.currency)}
                          </td>
                          <td className={`py-2 px-3 text-right font-semibold ${pnlUp ? 'text-up' : 'text-down'}`}>
                            {formatMoney(pos.unrealizedPnl, pos.currency, true)} ({formatSignedPercent(pos.unrealizedPnlPercent)})
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            )}

            {bottomTab === 'pending' && (
              <table className="w-full text-[11.5px]">
                <thead className="text-[10.5px] text-[var(--text-muted)] bg-[var(--bg-elevated)] sticky top-0 border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="text-left font-medium py-1.5 px-3">委托时间</th>
                    <th className="text-left font-medium py-1.5 px-3">标的</th>
                    <th className="text-center font-medium py-1.5 px-3">方向</th>
                    <th className="text-right font-medium py-1.5 px-3">委托价</th>
                    <th className="text-right font-medium py-1.5 px-3">数量</th>
                    <th className="text-right font-medium py-1.5 px-3">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] font-mono-num">
                  {pendingOrders.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center font-sans text-[var(--text-muted)]">
                        当前无待成交限价挂单
                      </td>
                    </tr>
                  ) : (
                    pendingOrders.map((ord) => (
                      <tr key={ord.id} className="hover:bg-[var(--bg-subtle)]">
                        <td className="py-2 px-3 text-[var(--text-muted)]">{formatDateTimeShort(ord.createdAt)}</td>
                        <td className="py-2 px-3 font-sans font-semibold text-[var(--text-primary)]">
                          {ord.name}{' '}
                          <span className="text-[10px] font-mono-num text-[var(--text-muted)]">{ord.symbol}</span>
                        </td>
                        <td className="py-2 px-3 text-center">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold font-sans ${
                              ord.side === 'BUY' ? 'text-up bg-up-soft' : 'text-down bg-down-soft'
                            }`}
                          >
                            {ord.side === 'BUY' ? '限价买' : '限价卖'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-[var(--text-primary)]">
                          {formatPrice(ord.price, ord.market)}
                        </td>
                        <td className="py-2 px-3 text-right text-[var(--text-secondary)]">
                          {ord.quantity.toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-right">
                          <button
                            onClick={() => cancelOrder(ord.id)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-500/35 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 text-[11px] font-sans font-semibold cursor-pointer"
                          >
                            <XCircle className="w-3 h-3" />
                            撤单
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {bottomTab === 'trades' && (
              <table className="w-full text-[11.5px]">
                <thead className="text-[10.5px] text-[var(--text-muted)] bg-[var(--bg-elevated)] sticky top-0 border-b border-[var(--border-subtle)]">
                  <tr>
                    <th className="text-left font-medium py-1.5 px-3">成交时间</th>
                    <th className="text-left font-medium py-1.5 px-3">标的</th>
                    <th className="text-center font-medium py-1.5 px-3">方向</th>
                    <th className="text-right font-medium py-1.5 px-3">成交价</th>
                    <th className="text-right font-medium py-1.5 px-3">数量</th>
                    <th className="text-right font-medium py-1.5 px-3">成交额 / 手续费</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] font-mono-num">
                  {marketTrades.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center font-sans text-[var(--text-muted)]">
                        暂无{marketMeta.label}成交记录
                      </td>
                    </tr>
                  ) : (
                    marketTrades.slice(0, 10).map((t) => (
                      <tr key={t.id} className="hover:bg-[var(--bg-subtle)]">
                        <td className="py-2 px-3 text-[var(--text-muted)]">{formatDateTimeShort(t.executedAt)}</td>
                        <td className="py-2 px-3 font-sans font-semibold text-[var(--text-primary)]">{t.name}</td>
                        <td className="py-2 px-3 text-center">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold font-sans ${
                              t.side === 'BUY' ? 'text-up bg-up-soft' : 'text-down bg-down-soft'
                            }`}
                          >
                            {t.side === 'BUY' ? '买入' : '卖出'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-[var(--text-primary)]">
                          {formatPrice(t.price, t.market)}
                        </td>
                        <td className="py-2 px-3 text-right text-[var(--text-secondary)]">
                          {t.quantity.toLocaleString()}
                        </td>
                        <td className="py-2 px-3 text-right text-[var(--text-secondary)]">
                          {formatMoney(t.amount, t.currency)}
                          <span className="text-[10px] text-[var(--text-muted)] ml-1">
                            (费 {formatMoney(t.fee, t.currency)})
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>

      {/* RIGHT: Order Book (or History Overview) + Order Execution Ticket */}
      <aside className="bg-[var(--bg-surface)] flex flex-col lg:border-l lg:border-[var(--border-subtle)]">
        <OrderBookPanel quote={activeQuote} />
        <OrderTicket key={activeSymbol} quote={activeQuote} />
      </aside>
    </div>
  );
}
