import { Search, Star, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTerminalStore } from '../store/terminalView';
import type { MarketType, StockQuote } from '../types/domain';
import { formatPrice, formatSignedPercent, MARKET_META } from '../utils/finance';

export function SearchModal() {
  const { directory, historyMode, searchOpen, setSearchOpen, selectSymbol, watchlist, toggleWatchlist, quotes, quoteOrder } = useTerminalStore();
  const [query, setQuery] = useState('');
  const [market, setMarket] = useState<MarketType | 'ALL'>('ALL');
  const [results, setResults] = useState<StockQuote[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(!searchOpen);
      } else if (e.key === 'Escape' && searchOpen) {
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [searchOpen, setSearchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    setTimeout(() => inputRef.current?.focus(), 30);
    const trimmed = query.trim();
    if (!trimmed) {
      const defaults = quoteOrder
        .map((s) => quotes[s])
        .filter((q): q is StockQuote => Boolean(q) && (market === 'ALL' || q.market === market))
        .slice(0, 12);
      setResults(defaults);
      setActiveIdx(0);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      directory
        .searchStocks(trimmed, market)
        .then((list) => {
          if (!cancelled) {
            setResults(list);
            setActiveIdx(0);
          }
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchOpen, query, market, query ? null : quotes, query ? null : quoteOrder]);

  if (!searchOpen) return null;

  const handleSelect = (symbol: string) => {
    setSearchOpen(false);
    setQuery('');
    selectSymbol(symbol, true);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 px-4 bg-black/65 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={() => setSearchOpen(false)} />
      <div
        className="relative z-10 w-full max-w-xl rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        {/* Input Row */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--border-subtle)]">
          <Search className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => Math.min(results.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && results[activeIdx]) {
                handleSelect(results[activeIdx].symbol);
              }
            }}
            placeholder="输入股票代码、中文名、英文名或行业（如 600519、NVDA、腾讯）..."
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          <button
            onClick={() => setSearchOpen(false)}
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Market Filter */}
        <div className="flex items-center gap-1.5 px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          {(['ALL', 'CN', 'US', 'HK'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMarket(m)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer transition-colors ${
                market === m
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {m === 'ALL' ? '全部市场' : MARKET_META[m].label}
            </button>
          ))}
        </div>

        {/* Results */}
        <div className="max-h-96 overflow-y-auto divide-y divide-[var(--border-subtle)]">
          {results.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              {historyMode ? '未找到匹配的历史数据，请尝试完整股票代码。' : '未找到匹配的股票。'}
            </div>
          ) : (
            results.map((item, idx) => {
              const isUp = item.change >= 0;
              const meta = MARKET_META[item.market];
              const starred = watchlist.includes(item.symbol);
              return (
                <div
                  key={item.symbol}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onClick={() => handleSelect(item.symbol)}
                  className={`flex items-center justify-between px-4 py-2.5 cursor-pointer transition-colors ${
                    idx === activeIdx ? 'bg-[var(--bg-subtle)]' : 'hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0"
                      style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                    >
                      {meta.label}
                    </span>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)] truncate">{item.name}</span>
                        <span className="text-[11px] font-mono-num text-[var(--text-muted)]">{item.symbol}</span>
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)] truncate">
                        {item.enName} · {item.sector}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right font-mono-num">
                      <div className={`text-xs font-semibold ${isUp ? 'text-up' : 'text-down'}`}>
                        {formatPrice(item.price, item.market)}
                      </div>
                      <div className={`text-[10px] ${isUp ? 'text-up' : 'text-down'}`}>
                        {formatSignedPercent(item.changePercent)}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleWatchlist(item.symbol);
                      }}
                      className={`p-1.5 rounded-md hover:bg-[var(--bg-surface)] cursor-pointer ${
                        starred ? 'text-amber-400' : 'text-[var(--text-muted)]'
                      }`}
                      title={starred ? '移出自选' : '加入自选'}
                    >
                      <Star className="w-3.5 h-3.5" fill={starred ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
