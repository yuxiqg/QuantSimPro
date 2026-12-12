import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Flame,
  Loader2,
  Search,
  Star,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Sparkline } from '../components/Sparkline';
import { useTerminalStore } from '../store/terminalView';
import type { CatalogSortKey, MarketHighlights, MarketType, StockQuote } from '../types/domain';
import {
  formatCompactVolume,
  formatMarketCap,
  formatPrice,
  formatSignedNumber,
  formatSignedPercent,
  MARKET_META,
} from '../utils/finance';

const PAGE_SIZE = 50;

export function MarketsPage() {
  const {
    directory,
    historyMode,
    loadHistoryPage,
    quotes,
    quoteOrder,
    priceFlash,
    watchlist,
    toggleWatchlist,
    selectSymbol,
    mergeQuotes,
  } = useTerminalStore();
  const [loadingMore, setLoadingMore] = useState(false);

  const [marketTab, setMarketTab] = useState<'ALL' | 'WATCH' | MarketType>('ALL');
  const [keyword, setKeyword] = useState('');
  const [sortKey, setSortKey] = useState<CatalogSortKey>('changePercent');
  const [catalogError, setCatalogError] = useState('');
  const [retry, setRetry] = useState(0);
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const [jumpInput, setJumpInput] = useState('');

  const [catalogItems, setCatalogItems] = useState<StockQuote[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [totalsByMarket, setTotalsByMarket] = useState<Record<MarketType, number> | null>(null);
  const [highlights, setHighlights] = useState<MarketHighlights | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchResults, setSearchResults] = useState<StockQuote[] | null>(null);
  const [searching, setSearching] = useState(false);

  const isSearchMode = keyword.trim().length > 0 && marketTab !== 'WATCH';

  // Fetch paginated full-market catalog from backend
  useEffect(() => {
    setCatalogError('');
    if (marketTab === 'WATCH' || isSearchMode) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    directory
      .getCatalog({
        market: marketTab,
        sort: sortKey,
        order: sortAsc ? 'asc' : 'desc',
        page,
        pageSize: PAGE_SIZE,
        highlights: page === 1,
      })
      .then((res) => {
        if (cancelled) return;
        setCatalogItems(res.items);
        setCatalogTotal(res.total);
        setTotalsByMarket(res.totalsByMarket);
        if (res.highlights) {
          setHighlights(res.highlights);
        }
        mergeQuotes(res.items);
      })
      .catch((err) => {
        if (!cancelled) {
          setCatalogItems([]);
          setCatalogError(err instanceof Error ? err.message : '榜单暂不可用');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [marketTab, sortKey, sortAsc, page, isSearchMode, retry, historyMode ? quotes : null]);

  // Full-market keyword search (220ms debounce)
  useEffect(() => {
    const trimmed = keyword.trim();
    if (!trimmed || marketTab === 'WATCH') {
      setSearchResults(null);
      setSearching(false);
      return;
    }

    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      directory
        .searchStocks(trimmed, marketTab)
        .then((list) => {
          if (cancelled) return;
          setSearchResults(list);
          mergeQuotes(list);
        })
        .catch(() => {
          if (!cancelled) setSearchResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [keyword, marketTab]);

  // Watchlist live quotes
  const watchlistRows = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return watchlist
      .map((s) => quotes[s])
      .filter((q): q is StockQuote => {
        if (!q) return false;
        if (!kw) return true;
        return (
          q.symbol.toLowerCase().includes(kw) ||
          q.name.toLowerCase().includes(kw) ||
          q.enName.toLowerCase().includes(kw) ||
          q.sector.toLowerCase().includes(kw)
        );
      })
      .sort((a, b) => {
        const diff = a[sortKey] - b[sortKey];
        return sortAsc ? diff : -diff;
      });
  }, [watchlist, quotes, keyword, sortKey, sortAsc]);

  // Display rows (overlay live WS quotes when available)
  const displayRows = useMemo(() => {
    if (marketTab === 'WATCH') return watchlistRows;
    const base = isSearchMode ? searchResults ?? [] : catalogItems;
    const mapped = base.map((item) => {
      const live = quotes[item.symbol];
      if (!live) return item;
      return {
        ...item,
        price: live.price,
        change: live.change,
        changePercent: live.changePercent,
        turnover: live.turnover || item.turnover,
        marketCap: live.marketCap > 0 ? live.marketCap : item.marketCap,
        sparkline: live.sparkline.length >= 2 ? live.sparkline : item.sparkline,
      };
    });
    if (isSearchMode) {
      return [...mapped].sort((a, b) => (a[sortKey] - b[sortKey]) * (sortAsc ? 1 : -1));
    }
    return mapped;
  }, [marketTab, watchlistRows, isSearchMode, searchResults, catalogItems, quotes, sortKey, sortAsc]);

  const fallbackQuotes = marketTab === 'WATCH' ? watchlistRows : [];
  const topGainers = highlights?.gainers?.length
    ? highlights.gainers
    : [...fallbackQuotes].sort((a, b) => b.changePercent - a.changePercent).slice(0, 3);
  const topLosers = highlights?.losers?.length
    ? highlights.losers
    : [...fallbackQuotes].sort((a, b) => a.changePercent - b.changePercent).slice(0, 3);
  const topActive = highlights?.active?.length
    ? highlights.active
    : [...fallbackQuotes].sort((a, b) => b.turnover - a.turnover).slice(0, 3);

  const totalPages = Math.max(1, Math.ceil(catalogTotal / PAGE_SIZE));
  const totalAll = totalsByMarket
    ? totalsByMarket.CN + totalsByMarket.US + totalsByMarket.HK
    : quoteOrder.length;

  const toggleSort = (key: CatalogSortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(false);
    }
    setPage(1);
  };

  const switchMarket = (tab: 'ALL' | 'WATCH' | MarketType) => {
    if (tab === marketTab) return;
    setMarketTab(tab);
    setHighlights(null);
    setCatalogTotal(0);
    setPage(1);
    setJumpInput('');
  };

  const handleJump = (e: React.FormEvent) => {
    e.preventDefault();
    const target = Number(jumpInput);
    if (Number.isInteger(target) && target >= 1 && target <= totalPages) {
      setPage(target);
      setJumpInput('');
    }
  };

  const pageNumbers = useMemo(() => {
    const start = Math.max(1, Math.min(page - 2, totalPages - 4));
    const end = Math.min(totalPages, start + 4);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  }, [page, totalPages]);

  const scopeLabel =
    marketTab === 'ALL' ? (historyMode ? '已加载' : '全市场') : marketTab === 'WATCH' ? '自选' : MARKET_META[marketTab].label;

  return (
    <div className="max-w-[1480px] w-full mx-auto p-4 space-y-3.5">
      {historyMode && (
        <div className="rounded-lg border border-[var(--amber-border)] bg-[var(--amber-soft)] px-3.5 py-2 flex flex-wrap justify-between items-center gap-3 text-xs">
          <span className="text-[var(--text-secondary)]">
            <strong className="text-[var(--amber)]">三市场历史行情</strong> · 榜单按已加载的 A 股 / 美股 / 港股计算，搜索或点击右侧按钮可继续加载更多标的，成交额按收盘价与成交量估算。
          </span>
          <button
            disabled={loadingMore}
            className="shrink-0 cursor-pointer px-3 py-1 rounded-md bg-[var(--amber)] text-[#090d14] font-semibold hover:brightness-105 disabled:opacity-50"
            onClick={async () => {
              setLoadingMore(true);
              try {
                await loadHistoryPage?.(marketTab === 'WATCH' ? 'ALL' : marketTab);
              } finally {
                setLoadingMore(false);
              }
            }}
          >
            {loadingMore ? '正在读取历史行情…' : '加载更多股票'}
          </button>
        </div>
      )}

      {/* Top Insight Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {/* Top Gainers */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <TrendingUp className="w-3.5 h-3.5 text-up" /> 领涨焦点
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">
              {scopeLabel}
              {historyMode ? '历史' : '实时'}涨幅榜
            </span>
          </div>
          <div className="space-y-1">
            {topGainers.map((q) => (
              <button
                key={q.symbol}
                onClick={() => selectSymbol(q.symbol, true)}
                className="w-full flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-[var(--bg-subtle)] cursor-pointer text-xs transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-[var(--text-primary)] truncate">{q.name}</span>
                  <span className="text-[10px] font-mono-num text-[var(--text-muted)] shrink-0">{q.code}</span>
                </div>
                <div className="flex items-center gap-2.5 font-mono-num shrink-0">
                  <span className="text-[var(--text-primary)]">{formatPrice(q.price, q.market)}</span>
                  <span className="text-up font-bold w-16 text-right">{formatSignedPercent(q.changePercent)}</span>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Top Losers */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <TrendingDown className="w-3.5 h-3.5 text-down" /> 领跌回调
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">
              {scopeLabel}
              {historyMode ? '历史' : '实时'}跌幅榜
            </span>
          </div>
          <div className="space-y-1">
            {topLosers.map((q) => (
              <button
                key={q.symbol}
                onClick={() => selectSymbol(q.symbol, true)}
                className="w-full flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-[var(--bg-subtle)] cursor-pointer text-xs transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-[var(--text-primary)] truncate">{q.name}</span>
                  <span className="text-[10px] font-mono-num text-[var(--text-muted)] shrink-0">{q.code}</span>
                </div>
                <div className="flex items-center gap-2.5 font-mono-num shrink-0">
                  <span className="text-[var(--text-primary)]">{formatPrice(q.price, q.market)}</span>
                  <span className="text-down font-bold w-16 text-right">{formatSignedPercent(q.changePercent)}</span>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Most Active */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-amber-400" /> 成交最活跃
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">{scopeLabel}资金焦点</span>
          </div>
          <div className="space-y-1">
            {!loading && !topActive.length && marketTab !== 'WATCH' && (
              <div className="text-xs text-[var(--text-muted)] py-2">成交额榜单暂不可用</div>
            )}
            {topActive.map((q) => (
              <button
                key={q.symbol}
                onClick={() => selectSymbol(q.symbol, true)}
                className="w-full flex items-center justify-between px-2 py-1.5 rounded-md hover:bg-[var(--bg-subtle)] cursor-pointer text-xs transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-[var(--text-primary)] truncate">{q.name}</span>
                  <span className="text-[10px] font-mono-num text-[var(--text-muted)] shrink-0">{q.code}</span>
                </div>
                <div className="flex items-center gap-2.5 font-mono-num shrink-0">
                  <span className="text-[var(--text-secondary)]">{formatCompactVolume(q.turnover, q.market)}</span>
                  <span className={`font-bold w-16 text-right ${q.change >= 0 ? 'text-up' : 'text-down'}`}>
                    {formatSignedPercent(q.changePercent)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Full-Market Screener Card */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 border-b border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `全部 (${totalAll.toLocaleString()})` },
                { id: 'CN', label: `A股 · 沪深京${totalsByMarket ? ` (${totalsByMarket.CN.toLocaleString()})` : ''}` },
                { id: 'US', label: `美股 · US${totalsByMarket ? ` (${totalsByMarket.US.toLocaleString()})` : ''}` },
                { id: 'HK', label: `港股 · HKEX${totalsByMarket ? ` (${totalsByMarket.HK.toLocaleString()})` : ''}` },
                { id: 'WATCH', label: `我的自选 (${watchlist.length})` },
              ] as const
            ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => switchMarket(tab.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    marketTab === tab.id
                      ? historyMode
                        ? 'bg-[var(--amber)] text-[#090d14]'
                        : 'bg-[var(--accent)] text-white'
                      : 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
          </div>

          <div className="flex items-center gap-2 h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] focus-within:border-[var(--accent)] w-full sm:w-72">
            {searching ? (
              <Loader2 className="w-3.5 h-3.5 text-[var(--accent)] animate-spin shrink-0" />
            ) : (
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            )}
            <input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder={historyMode ? '搜索三市场股票并载入历史行情（如 比亚迪、NVDA、腾讯）' : '全市场直搜任意代码 / 名称（如 比亚迪、BABA）'}
              className="flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none min-w-0"
            />
            {keyword && (
              <button
                onClick={() => setKeyword('')}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {isSearchMode && (
          <div className="px-4 py-2 bg-[var(--accent-soft)] border-b border-[var(--border-subtle)] flex items-center justify-between text-xs">
            <span className="text-[var(--text-secondary)]">
              {historyMode ? '历史行情' : '全市场'}搜索「<strong className="text-[var(--text-primary)]">{keyword.trim()}</strong>」找到{' '}
              <strong className="font-mono-num text-[var(--accent)]">{displayRows.length}</strong> 只匹配股票
            </span>
            <button onClick={() => setKeyword('')} className="text-[var(--accent)] hover:underline cursor-pointer">
              返回榜单
            </button>
          </div>
        )}

        {catalogError && (
          <div role="alert" className="px-4 py-3 text-xs text-[var(--amber)] border-b border-[var(--border-subtle)]">
            {catalogError}
            <button className="ml-3 underline cursor-pointer" onClick={() => setRetry((n) => n + 1)}>
              重试
            </button>
          </div>
        )}

        <div className="relative overflow-x-auto">
          {loading && (
            <div className="absolute inset-0 z-10 bg-[var(--bg-surface)]/70 flex items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
              {historyMode ? '正在加载历史行情…' : '正在拉取全市场实时行情...'}
            </div>
          )}

          <table className="w-full text-xs">
            <thead className="text-[10.5px] text-[var(--text-muted)] bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] whitespace-nowrap">
              <tr>
                <th className="py-2 pl-4 pr-2 text-left font-semibold w-8">自选</th>
                <th className="py-2 px-3 text-left font-semibold">股票名称 / 代码</th>
                <th className="py-2 px-3 text-left font-semibold">板块</th>
                <th className="py-2 px-3 text-right font-semibold">
                  <button
                    onClick={() => toggleSort('price')}
                    className={`inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)] ${
                      sortKey === 'price' ? 'text-[var(--accent)]' : ''
                    }`}
                  >
                    最新价 <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2 px-3 text-right font-semibold">涨跌额</th>
                <th className="py-2 px-3 text-right font-semibold">
                  <button
                    onClick={() => toggleSort('changePercent')}
                    className={`inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)] ${
                      sortKey === 'changePercent' ? 'text-[var(--accent)]' : ''
                    }`}
                  >
                    涨跌幅 <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2 px-3 text-right font-semibold">
                  <button
                    onClick={() => toggleSort('turnover')}
                    className={`inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)] ${
                      sortKey === 'turnover' ? 'text-[var(--accent)]' : ''
                    }`}
                  >
                    {historyMode ? '估算成交额' : '成交额'} <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2 px-3 text-right font-semibold">
                  <button
                    onClick={() => !historyMode && toggleSort('marketCap')}
                    className={`inline-flex items-center gap-1 cursor-pointer hover:text-[var(--text-primary)] ${
                      sortKey === 'marketCap' ? 'text-[var(--accent)]' : ''
                    }`}
                  >
                    总市值 <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2 px-3 text-center font-semibold">日内趋势</th>
                <th className="py-2 pl-3 pr-4 text-right font-semibold">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {displayRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-[var(--text-muted)]">
                    {marketTab === 'WATCH'
                      ? '暂无自选股，可在行情榜单中点击星标添加关注'
                      : searching || loading
                      ? '加载中...'
                      : '未找到匹配的股票'}
                  </td>
                </tr>
              ) : (
                displayRows.map((q) => {
                  const isUp = q.change >= 0;
                  const meta = MARKET_META[q.market];
                  const starred = watchlist.includes(q.symbol);
                  const flash = priceFlash[q.symbol];
                  return (
                    <tr
                      key={q.symbol}
                      onClick={() => selectSymbol(q.symbol, true)}
                      className={`hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors ${
                        flash === 'up' ? 'flash-up' : flash === 'down' ? 'flash-down' : ''
                      }`}
                    >
                      <td className="py-2.5 pl-4 pr-2">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleWatchlist(q.symbol);
                          }}
                          className={`p-1 rounded hover:bg-[var(--bg-elevated)] cursor-pointer ${
                            starred ? 'text-amber-400' : 'text-[var(--text-muted)]'
                          }`}
                        >
                          <Star className="w-3.5 h-3.5" fill={starred ? 'currentColor' : 'none'} />
                        </button>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <span
                            className="text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0"
                            style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                          >
                            {meta.shortLabel}
                          </span>
                          <div className="min-w-0">
                            <div className="font-semibold text-[var(--text-primary)] truncate max-w-44">{q.name}</div>
                            <div className="text-[10px] font-mono-num text-[var(--text-muted)]">{q.symbol}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-[var(--text-secondary)] whitespace-nowrap">{q.sector || '--'}</td>
                      <td className={`py-2.5 px-3 text-right font-mono-num font-bold ${isUp ? 'text-up' : 'text-down'}`}>
                        {formatPrice(q.price, q.market)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono-num ${isUp ? 'text-up' : 'text-down'}`}>
                        {formatSignedNumber(q.change)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num">
                        <span
                          className={`inline-block px-2 py-0.5 rounded font-bold ${
                            isUp ? 'text-up bg-up-soft' : 'text-down bg-down-soft'
                          }`}
                        >
                          {formatSignedPercent(q.changePercent)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[var(--text-secondary)]">
                        {formatCompactVolume(q.turnover, q.market)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[var(--text-secondary)]">
                        {historyMode ? '—' : formatMarketCap(q.marketCap, q.currency)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex justify-center">
                          <Sparkline data={q.sparkline} isUp={isUp} />
                        </div>
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            selectSymbol(q.symbol, true);
                          }}
                          className="px-2.5 py-1 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer"
                        >
                          交易
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Full-Market Pagination Bar */}
        {marketTab !== 'WATCH' && !isSearchMode && catalogTotal > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs">
            <div className="text-[var(--text-muted)] font-mono-num">
              共 <strong className="text-[var(--text-primary)]">{catalogTotal.toLocaleString()}</strong> 只真实股票 · 第{' '}
              <strong className="text-[var(--text-primary)]">{page}</strong> / {totalPages.toLocaleString()} 页
            </div>

            <div className="flex items-center gap-1.5">
              <button
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> 上一页
              </button>

              {pageNumbers.map((n) => (
                <button
                  key={n}
                  disabled={loading}
                  onClick={() => setPage(n)}
                  className={`min-w-7 h-7 px-2 rounded-md font-mono-num text-xs cursor-pointer transition-colors ${
                    n === page
                      ? 'bg-[var(--accent)] text-white font-semibold'
                      : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {n}
                </button>
              ))}

              <button
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
              >
                下一页 <ChevronRight className="w-3.5 h-3.5" />
              </button>

              <form onSubmit={handleJump} className="hidden sm:flex items-center gap-1 ml-2">
                <span className="text-[var(--text-muted)]">跳至</span>
                <input
                  value={jumpInput}
                  onChange={(e) => setJumpInput(e.target.value.replace(/\D/g, ''))}
                  placeholder={String(page)}
                  className="w-14 h-7 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-center font-mono-num text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
                <button
                  type="submit"
                  className="h-7 px-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  GO
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
