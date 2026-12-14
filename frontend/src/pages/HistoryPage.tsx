import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Archive, CalendarDays, Check, Clock3, StepForward, Trash2, X } from 'lucide-react';
import { getDataClient } from '../services/dataClient';
import { LiveApiClient } from '../services/liveClient';
import { useTerminalStore } from '../store/useTerminalStore';
import { HistoricalTerminal } from '../store/terminalView';
import { historicalCatalog, ledger, quotesFor, type Game, type Save } from '../store/replayView';
import { mergeReplay, type ReplayUpdate } from '../store/replayDelta';
import type { EquityRange, KlineBar, KlineInterval, MarketType, StockQuote } from '../types/domain';
import { MARKET_META } from '../utils/finance';
import './history.css';

const api = () => getDataClient() as LiveApiClient;
const message = (e: unknown) => (e instanceof Error ? e.message : '历史行情暂不可用');
const before = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
type Children = (toolbar: ReactNode) => ReactNode;
type Setup = { start: string };

function seedSymbols(start: string) {
  return [
    start < '2002-01-01' ? '000001.SZ' : '600519.SH',
    start < '1985-01-01' ? 'IBM.US' : 'AAPL.US',
    start < '2005-01-01' ? '00005.HK' : '00700.HK',
  ];
}

export function HistoryPage({ children }: { children: Children }) {
  const { setTradingMode, pushToast, user } = useTerminalStore();
  const [initial, setInitial] = useState<Game>();
  const [dialog, setDialog] = useState<'date' | 'saves'>();
  const [saves, setSaves] = useState<Save[]>([]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<Setup>({
    start: before(365),
  });
  const lastKey = 'quantsim_last_replay_' + user!.id;

  const enter = (game: Game) => {
    setInitial(game);
    localStorage.setItem(lastKey, game.id);
    setSetup({ start: game.start });
    setDialog(undefined);
    setConfirmDeleteId(null);
    setError('');
  };

  const create = ({ start }: Setup) =>
    api().replay<Game>('', {
      symbols: seedSymbols(start),
      start,
      interval: '1d',
      initialCashCny: 0,
      initialCashUsd: 0,
      initialCashHkd: 0,
    });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await api().replay<Save[]>();
        if (cancelled) return;
        const last = list.find((s) => s.id === localStorage.getItem(lastKey)) ?? list[0];
        const game = last ? await api().replay<Game>(last.id) : await create(setup);
        if (!cancelled) enter(game);
      } catch (e) {
        if (!cancelled) {
          setError(message(e));
          setDialog('date');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function open(id?: string) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      enter(id ? await api().replay<Game>(id) : await create(setup));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function removeSave(id: string) {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await api().deleteReplay(id);
      localStorage.removeItem('quantsim_watch_' + id);
      const remaining = saves.filter((s) => s.id !== id);
      setSaves(remaining);
      setConfirmDeleteId(null);
      pushToast({ kind: 'info', title: '已删除历史存档' });
      if (initial?.id === id) {
        if (remaining.length > 0) {
          const nextGame = await api().replay<Game>(remaining[0].id);
          enter(nextGame);
        } else {
          localStorage.removeItem(lastKey);
          setInitial(undefined);
          setDialog('date');
        }
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }

  function show(which: 'date' | 'saves') {
    setError('');
    setConfirmDeleteId(null);
    setDialog(which);
    if (which === 'saves') {
      void api()
        .replay<Save[]>()
        .then(setSaves)
        .catch((e) => setError(message(e)));
    }
  }

  const close = () => {
    if (!busy) {
      setConfirmDeleteId(null);
      if (initial) setDialog(undefined);
      else setTradingMode('live');
    }
  };

  return (
    <>
      {initial ? (
        <Session key={initial.id} initial={initial} show={show}>
          {children}
        </Session>
      ) : (
        <div className="p-6 text-sm text-[var(--text-secondary)]">
          正在加载历史行情数据…
          <button className="ml-4 text-[var(--accent)] cursor-pointer" onClick={() => setTradingMode('live')}>
            返回实时盘
          </button>
        </div>
      )}
      {dialog && (
        <div className="replay fixed inset-0 z-50 grid place-items-center bg-black/65 backdrop-blur-xs p-4">
          <div className="fixed inset-0" onClick={close} />
          <section
            className="rp-panel relative z-10 w-full max-w-md space-y-4"
            role="dialog"
            aria-label={dialog === 'date' ? '选择历史日期' : '历史存档'}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[var(--amber)]">
                {dialog === 'date' ? (
                  <>
                    <CalendarDays size={16} />
                    新建历史炒股存档
                  </>
                ) : (
                  <>
                    <Archive size={16} />
                    历史存档
                  </>
                )}
              </h2>
              <button disabled={busy} onClick={close} aria-label="关闭" className="!p-1.5 !border-transparent !bg-transparent">
                <X size={15} />
              </button>
            </div>
            {dialog === 'date' ? (
              <form
                className="space-y-3.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void open();
                }}
              >
                <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  开始日期
                  <input
                    type="date"
                    className="mt-1.5 font-mono-num"
                    min="1900-01-01"
                    max={before(0)}
                    required
                    value={setup.start}
                    onChange={(e) => setSetup({ start: e.target.value })}
                  />
                </label>
                <p className="rp-muted">
                  非交易日自动顺延至下一交易日；初始资金默认为 0，进入后可随时在各市场充值。
                  K 线按交易日推进，可在图表工具栏切换分钟/周线查看；新建存档会保留原有存档。
                </p>
                <button type="submit" disabled={busy} className="rp-primary w-full">
                  {busy ? '正在读取历史数据…' : '进入所选日期'}
                </button>
              </form>
            ) : (
              <div className="max-h-[60vh] overflow-auto space-y-2">
                {saves.length === 0 ? (
                  <div className="py-6 text-center rp-muted">暂无历史存档</div>
                ) : (
                  saves.map((s) => {
                    const isCurrent = s.id === initial?.id;
                    const confirming = confirmDeleteId === s.id;
                    return (
                      <div key={s.id} className="rp-save-row">
                        <button
                          type="button"
                          className="rp-save"
                          disabled={busy}
                          onClick={() => void open(s.id)}
                        >
                          <span>
                            <strong className="font-mono-num">
                              {s.clock}
                            </strong>
                            <small className="block rp-muted mt-0.5 font-mono-num">
                              始于 {s.start}
                            </small>
                          </span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded shrink-0 ${
                              isCurrent
                                ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
                                : 'text-[var(--text-muted)]'
                            }`}
                          >
                            {isCurrent ? '当前' : '切换'}
                          </span>
                        </button>
                        {confirming ? (
                          <>
                            <button
                              type="button"
                              className="rp-danger"
                              disabled={busy}
                              onClick={() => void removeSave(s.id)}
                            >
                              确认删除
                            </button>
                            <button
                              type="button"
                              className="rp-delete"
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="rp-delete"
                            disabled={busy}
                            title="删除该存档"
                            aria-label="删除存档"
                            onClick={() => setConfirmDeleteId(s.id)}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
            {error && (
              <p role="alert" className="rp-error">
                {error}
              </p>
            )}
          </section>
        </div>
      )}
    </>
  );
}

function Session({
  initial,
  children,
  show,
}: {
  initial: Game;
  children: Children;
  show: (which: 'date' | 'saves') => void;
}) {
  const live = useTerminalStore();
  const [game, setGame] = useState(initial);
  const current = useRef(initial);
  const initialForMarket =
    initial.stocks.find((s) => s.market === live.activeMarket && s.bars.length) ??
    initial.stocks.find((s) => s.bars.length)!;
  const [symbol, setSymbol] = useState(initialForMarket.symbol);
  const lastSymbolByMarket = useRef<Partial<Record<MarketType, string>>>({
    [initialForMarket.market]: initialForMarket.symbol,
  });
  const [interval, setIntervalType] = useState<KlineInterval>(initial.interval);
  const [aux, setAux] = useState<{ key: string; bars: KlineBar[] }>();
  const [limit, setLimit] = useState<number | null>(null);
  const [range, setRange] = useState<EquityRange>('1M');
  const [search, setSearch] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [storeStats, setStoreStats] = useState<
    Record<MarketType, { symbols: number; bars: number; minDate: string; maxDate: string }> | undefined
  >(undefined);
  const [catalogMap, setCatalogMap] = useState<Record<string, StockQuote>>({});
  const [catalogPageByMkt, setCatalogPageByMkt] = useState<Record<MarketType, number>>({ CN: 0, US: 0, HK: 0 });
  const [catalogTotalByMkt, setCatalogTotalByMkt] = useState<Record<MarketType, number>>({ CN: 0, US: 0, HK: 0 });
  const [catalogLoading, setCatalogLoading] = useState(false);
  const key = 'quantsim_watch_' + game.id;
  const [watch, setWatch] = useState<string[]>(() => localStorage.getItem(key)?.split(',').filter(Boolean) ?? []);
  const minute = game.interval === '1m';
  const activeMarket = live.activeMarket;
  const activeMarketMeta = MARKET_META[activeMarket];
  const tapeQuotes = useMemo(() => quotesFor(game), [game]);
  const quotes = useMemo(() => ({ ...catalogMap, ...tapeQuotes }), [catalogMap, tapeQuotes]);
  const quoteOrder = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of Object.keys(tapeQuotes)) {
      if (!seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
    for (const s of Object.keys(catalogMap)) {
      if (!seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
    return out;
  }, [tapeQuotes, catalogMap]);
  const account = useMemo(() => ledger(game, live.fxRates, range, activeMarket), [game, live.fxRates, range, activeMarket]);
  const stock =
    game.stocks.find((s) => s.symbol === symbol && s.market === activeMarket && s.bars.length) ??
    game.stocks.find((s) => s.market === activeMarket && s.bars.length) ??
    game.stocks.find((s) => s.symbol === symbol) ??
    game.stocks.find((s) => s.bars.length)!;
  const chartKey = [game.clock, stock.symbol, interval].join('/');
  const base = interval === game.interval;

  useEffect(() => {
    if (base) return;
    let cancelled = false;
    api()
      .replayBars(game.id, stock.symbol, interval)
      .then((bars) => {
        if (!cancelled) setAux({ key: chartKey, bars });
      })
      .catch(() => {
        if (!cancelled) setAux({ key: chartKey, bars: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [chartKey]);

  const accept = useCallback((next: Game) => {
    const old = current.current;
    if (next.version > old.version || (next.version === old.version && next.stocks.length > old.stocks.length)) {
      current.current = next;
      setGame(next);
    }
  }, []);

  const expand = useCallback(
    async (params: { query?: string; market?: MarketType | 'ALL'; symbols?: string[]; page?: number }) => {
      const { snapshot, matches } = await api().expandReplay<{ snapshot: Game; matches: string[] }>(initial.id, params);
      accept(snapshot);
      const rows = quotesFor(current.current);
      return matches.map((s) => rows[s]).filter(Boolean);
    },
    [initial.id, accept]
  );

  const quotesRef = useRef(quotes);
  quotesRef.current = quotes;
  const directory = useMemo(
    () => ({
      getCatalog: async (params: Parameters<LiveApiClient['replayCatalog']>[1] = {}) => {
        try {
          return await api().replayCatalog(game.id, params);
        } catch {
          return historicalCatalog(quotesRef.current, params);
        }
      },
      searchStocks: async (query: string, market: MarketType | 'ALL' = 'ALL') => {
        try {
          const res = await api().replayCatalog(game.id, {
            market,
            q: query,
            page: 1,
            pageSize: 30,
          });
          if (res.items.length > 0) {
            setCatalogMap((prev) => {
              const next = { ...prev };
              for (const item of res.items) next[item.symbol] = item;
              return next;
            });
            return res.items;
          }
        } catch {
          // fallback to tape + expand below
        }
        const q = query.trim().toUpperCase();
        const local = Object.values(quotesRef.current).filter(
          (s) =>
            (market === 'ALL' || s.market === market) &&
            (s.symbol.includes(q) || s.name.toUpperCase().includes(q))
        );
        if (local.length) return local;
        try {
          return await expand({ query, market });
        } catch (e) {
          setError(message(e));
          return [];
        }
      },
    }),
    [game.id, game.clock, expand]
  );

  // Load offline history store stats once
  useEffect(() => {
    let cancelled = false;
    api()
      .historyStoreStats()
      .then((st) => {
        if (!cancelled) setStoreStats(st);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Load page 1 of the historical cross-section for activeMarket whenever clock or activeMarket changes
  useEffect(() => {
    let cancelled = false;
    setCatalogLoading(true);
    api()
      .replayCatalog(game.id, {
        market: activeMarket,
        sort: 'changePercent',
        order: 'desc',
        page: 1,
        pageSize: 50,
      })
      .then((res) => {
        if (cancelled) return;
        setCatalogMap((prev) => {
          // Drop stale prices from previous clock dates for activeMarket while keeping other markets until switched.
          const next: Record<string, StockQuote> = {};
          for (const [k, v] of Object.entries(prev)) {
            if (v.market !== activeMarket) next[k] = v;
          }
          for (const item of res.items) {
            next[item.symbol] = item;
          }
          return next;
        });
        setCatalogPageByMkt((prev) => ({ ...prev, [activeMarket]: 1 }));
        setCatalogTotalByMkt((prev) => ({
          ...prev,
          ...(res.totalsByMarket ?? {}),
          [activeMarket]: res.total,
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [game.id, game.clock, activeMarket]);

  // Auto-load default CN/US/HK stocks in the background right after opening the replay
  useEffect(() => {
    const timer = window.setTimeout(() => void expand({ market: 'ALL' }).catch((e) => setError(message(e))), 50);
    return () => window.clearTimeout(timer);
  }, [expand]);

  const lock = useRef(false);
  const act = useCallback(
    async (action: { kind: string; [key: string]: unknown }) => {
      if (lock.current) throw new Error('正在保存上一步，请稍后再试');
      lock.current = true;
      setBusy(true);
      setError('');
      try {
        const base = current.current;
        const update = await api().replay<ReplayUpdate>(initial.id, { ...action, version: base.version }, base.clock);
        // The POST may already be committed. Recover with a read, never by retrying it.
        const next = mergeReplay(current.current, update) ?? await api().replay<Game>(initial.id);
        accept(next);
        return next;
      } catch (e) {
        setError(message(e));
        if (message(e).includes('进度已更新')) accept(await api().replay<Game>(initial.id));
        throw e;
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [initial.id, accept]
  );

  const step = useCallback(() => act({ kind: 'step' }).catch(() => setSpeed(1)), [act]);

  useEffect(() => {
    if (game.finished) return;
    const elapsed = minute ? 60000 : 86400000;
    const timer = window.setInterval(() => {
      if (!lock.current) void step();
    }, elapsed / speed);
    return () => window.clearInterval(timer);
  }, [game.finished, minute, speed, step]);

  const rates = minute ? [1, 2, 5, 10, 30, 60, 120] : [1, 2, 5, 10, 3600, 14400, 86400, 172800];

  // Exact 32px (h-8) Time Machine bar matching MarketTickerBar height
  const toolbar = (
    <div className="replay">
      <div className="rp-clock h-8 flex items-center gap-2 px-3.5 overflow-x-auto no-scrollbar">
        <div className="inline-flex items-center gap-1.5 h-[22px] px-2 rounded bg-[var(--bg-input)] border border-[var(--amber-border)] shrink-0">
          <Clock3 size={12} className="text-[var(--amber)]" />
          <b className="font-mono-num text-[var(--amber)] text-[11.5px] leading-none">{game.clock}</b>
        </div>
        <span
          className="text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0"
          style={{ backgroundColor: activeMarketMeta.badgeBg, color: activeMarketMeta.badgeText }}
        >
          {activeMarketMeta.label} · {minute ? '分钟' : '日线'}
        </span>
        <span className="rp-muted hidden xl:inline shrink-0 whitespace-nowrap">
          {minute ? `${activeMarketMeta.fullLabel} · 分钟历史回放` : `${activeMarketMeta.fullLabel} · 日线历史回放`}
        </span>

        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          <span className="rp-muted hidden lg:inline font-mono-num whitespace-nowrap">
            {game.finished
              ? '已到末尾'
              : speed === 1
              ? '正常速度'
              : (minute ? 60 : 86400) / speed + ' 秒 / ' + (minute ? '分钟' : '交易日')}
          </span>
          <select aria-label="时间倍速" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} className="font-mono-num">
            {rates.map((rate) => (
              <option key={rate} value={rate}>
                {rate}×{rate === 1 ? ' 正常' : ''}
              </option>
            ))}
          </select>
          <button className="rp-step-primary" disabled={busy || game.finished} onClick={() => void step()}>
            <StepForward size={12} />
            {minute ? '下一分钟' : '下一交易日'}
          </button>
          <button onClick={() => show('date')}>
            <CalendarDays size={12} />
            选择日期
          </button>
          <button disabled={busy} onClick={() => show('saves')}>
            <Archive size={12} />
            存档
          </button>
          <span className="rp-muted hidden sm:inline-flex items-center gap-1 whitespace-nowrap">
            <Check size={12} />
            {busy ? '保存中' : '已保存'}
          </span>
        </div>
      </div>
      {error && (
        <div role="alert" className="rp-error mx-3.5 my-1.5 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button onClick={() => setError('')}>关闭</button>
        </div>
      )}
    </div>
  );

  return (
    <HistoricalTerminal.Provider
      value={{
        ...live,
        ...account,
        historyMode: true,
        activeTab: live.activeTab,
        activeMarket,
        marketCatalogPage: catalogPageByMkt,
        marketCatalogTotal: catalogTotalByMkt,
        marketCatalogLoading: catalogLoading,
        historyStoreStats: storeStats,
        activeSymbol: stock.symbol,
        quotes,
        quoteOrder,
        selectedLimitPrice: limit,
        setSelectedLimitPrice: setLimit,
        orderBook: null,
        priceFlash: {},
        indices: [],
        mergeQuotes: ignore,
        searchOpen: search,
        setSearchOpen: setSearch,
        watchlist: watch,
        equityRange: range,
        setEquityRange: async (r) => setRange(r),
        klineInterval: interval,
        setKlineInterval: async (iv) => setIntervalType(iv),
        klineBars: base ? stock.bars : aux?.key === chartKey ? aux.bars : [],
        klineLoading: !base && aux?.key !== chartKey,
        loadHistoryPage: async (market = 'ALL') => {
          const pageKey = `quantsim_page_${game.id}_${market}`;
          const page = Number(localStorage.getItem(pageKey) || 1);
          const count = current.current.stocks.length;
          try {
            await expand({ page, market });
            localStorage.setItem(pageKey, String(page + 1));
            const added = current.current.stocks.length - count;
            live.pushToast({
              kind: 'info',
              title: added ? '已加载 ' + added + ' 只历史股票' : '这批股票没有新增行情，可继续加载下一批',
            });
          } catch (e) {
            setError(message(e));
          }
        },
        loadMoreMarketQuotes: async (targetMarket) => {
          const m = targetMarket ?? activeMarket;
          if (catalogLoading) return;
          const nextPage = (catalogPageByMkt[m] || 0) + 1;
          const totalForM = catalogTotalByMkt[m] || 0;
          const loadedForM = quoteOrder.filter((sym) => quotes[sym]?.market === m).length;
          if (totalForM > loadedForM) {
            setCatalogLoading(true);
            try {
              const res = await api().replayCatalog(game.id, {
                market: m,
                sort: 'changePercent',
                order: 'desc',
                page: nextPage,
                pageSize: 50,
              });
              if (res.items.length > 0) {
                setCatalogMap((prev) => {
                  const next = { ...prev };
                  for (const item of res.items) next[item.symbol] = item;
                  return next;
                });
              }
              setCatalogPageByMkt((prev) => ({ ...prev, [m]: nextPage }));
              setCatalogTotalByMkt((prev) => ({
                ...prev,
                ...(res.totalsByMarket ?? {}),
                [m]: res.total,
              }));
            } finally {
              setCatalogLoading(false);
            }
          } else {
            const pageKey = `quantsim_page_${game.id}_${m}`;
            const page = Number(localStorage.getItem(pageKey) || 1);
            const count = current.current.stocks.length;
            setCatalogLoading(true);
            try {
              await expand({ page, market: m });
              localStorage.setItem(pageKey, String(page + 1));
              const added = current.current.stocks.length - count;
              live.pushToast({
                kind: 'info',
                title: added ? '已加载 ' + added + ' 只历史股票' : '这批股票没有新增行情，可继续加载下一批',
              });
            } catch (e) {
              setError(message(e));
            } finally {
              setCatalogLoading(false);
            }
          }
        },
        directory,
        setActiveTab: (t) => {
          if (t === 'history') {
            live.setTradingMode('live');
          } else {
            live.setActiveTab(t);
          }
        },
        selectSymbol: async (s, trade) => {
          let targetQuote = tapeQuotes[s];
          if (!targetQuote) {
            try {
              const loaded = await expand({ symbols: [s] });
              targetQuote = loaded.find((item) => item.symbol === s) ?? quotesFor(current.current)[s];
            } catch (e) {
              setError(message(e));
              return;
            }
          }
          if (!targetQuote) return;
          lastSymbolByMarket.current[targetQuote.market] = s;
          if (targetQuote.market !== activeMarket) {
            if (typeof localStorage !== 'undefined') localStorage.setItem('quantsim_active_market', targetQuote.market);
            useTerminalStore.setState({ activeMarket: targetQuote.market });
          }
          setSymbol(s);
          setLimit(null);
          if (trade) live.setActiveTab('trade');
        },
        setActiveMarket: async (market) => {
          if (typeof localStorage !== 'undefined') localStorage.setItem('quantsim_active_market', market);
          useTerminalStore.setState({ activeMarket: market });
          const pickFromCurrent = () => {
            const remembered = lastSymbolByMarket.current[market];
            if (remembered) {
              const found = current.current.stocks.find((s) => s.symbol === remembered && s.bars.length);
              if (found) return found.symbol;
            }
            return current.current.stocks.find((s) => s.market === market && s.bars.length)?.symbol ?? null;
          };
          const marketCount = current.current.stocks.filter((s) => s.market === market && s.bars.length).length;
          let target = pickFromCurrent();
          if (!target) {
            try {
              await expand({ market });
              target = pickFromCurrent();
            } catch (e) {
              setError(message(e));
            }
          } else if (marketCount < 6) {
            void expand({ market }).catch(() => {});
          }
          if (target) {
            lastSymbolByMarket.current[market] = target;
            setSymbol(target);
            setLimit(null);
          }
        },
        toggleWatchlist: async (s) => {
          const list = watch.includes(s) ? watch.filter((x) => x !== s) : [...watch, s];
          setWatch(list);
          localStorage.setItem(key, list.join(','));
        },
        submitOrder: async (req) => {
          const next = await act({ kind: req.side.toLowerCase(), symbol: req.symbol, quantity: req.quantity, price: req.price });
          const pending = next.pending.find((o) => !game.pending.some((old) => old.id === o.id));
          const id = pending?.id ?? next.events[0].id;
          live.pushToast({ kind: 'success', title: pending ? '历史限价单已提交' : '历史委托已成交' });
          return ledger(next, live.fxRates, range).orders.find((o) => o.id === id)!;
        },
        cancelOrder: async (orderId) => {
          try {
            await act({ kind: 'cancel', orderId });
          } catch {
            /* toolbar shows the error */
          }
        },
        resetAccount: async () => {
          await act({ kind: 'reset' });
          live.pushToast({ kind: 'success', title: '历史账户资金已归零' });
        },
        deposit: async (market, amount) => {
          await act({ kind: 'deposit', market, amount });
          live.pushToast({ kind: 'success', title: '历史账户充值已到账' });
        },
      }}
    >
      {children(toolbar)}
    </HistoricalTerminal.Provider>
  );
}

function ignore() {}
