import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Archive, CalendarDays, Check, Clock3, StepForward, X } from 'lucide-react';
import { getDataClient } from '../services/dataClient';
import { LiveApiClient } from '../services/liveClient';
import { useTerminalStore } from '../store/useTerminalStore';
import { HistoricalTerminal } from '../store/terminalView';
import { historicalCatalog, ledger, quotesFor, type Game, type Save } from '../store/replayView';
import type { Capital, EquityRange, KlineBar, KlineInterval, MarketType } from '../types/domain';
import { CapitalFields, defaults } from '../components/Funding';
import { formatMoney } from '../utils/finance';
import './history.css';

const api = () => getDataClient() as LiveApiClient;
const message = (e: unknown) => (e instanceof Error ? e.message : '历史行情暂不可用');
const before = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
type Children = (toolbar: ReactNode) => ReactNode;
type Setup = { start: string; interval: Game['interval']; capital: Capital };

function seedSymbols(start: string) {
  return [
    start < '2002-01-01' ? '000001.SZ' : '600519.SH',
    start < '1985-01-01' ? 'IBM.US' : 'AAPL.US',
    start < '2005-01-01' ? '00005.HK' : '00700.HK',
  ];
}

export function HistoryPage({ children }: { children: Children }) {
  const { setTradingMode, user } = useTerminalStore();
  const [initial, setInitial] = useState<Game>();
  const [dialog, setDialog] = useState<'date' | 'saves'>();
  const [saves, setSaves] = useState<Save[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<Setup>({
    start: before(365),
    interval: '1d',
    capital: { ...defaults },
  });
  const lastKey = 'quantsim_last_replay_' + user!.id;

  const enter = (game: Game) => {
    setInitial(game);
    localStorage.setItem(lastKey, game.id);
    setSetup((prev) => ({ ...prev, interval: game.interval, start: game.start }));
    setDialog(undefined);
    setError('');
  };

  const create = ({ start, interval, capital }: Setup) =>
    api().replay<Game>('', {
      symbols: seedSymbols(start),
      start,
      interval,
      initialCashCny: capital.initialCashCny,
      initialCashUsd: capital.initialCashUsd,
      initialCashHkd: capital.initialCashHkd,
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

  function show(which: 'date' | 'saves') {
    setError('');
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
                <div className="rp-row">
                  {(['1d', '1m'] as const).map((iv) => (
                    <button
                      key={iv}
                      type="button"
                      aria-pressed={setup.interval === iv}
                      onClick={() => {
                        setSetup({
                          ...setup,
                          interval: iv,
                          start: iv === '1m' && setup.start < before(30) ? before(7) : setup.start,
                        });
                        setError('');
                      }}
                    >
                      {iv === '1d' ? '按交易日' : '按分钟'}
                    </button>
                  ))}
                </div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  开始日期（同时开启 A 股 / 美股 / 港股）
                  <input
                    type="date"
                    className="mt-1.5 font-mono-num"
                    min="1900-01-01"
                    max={before(0)}
                    required
                    value={setup.start}
                    onChange={(e) => setSetup({ ...setup, start: e.target.value })}
                  />
                </label>
                <CapitalFields value={setup.capital} change={(capital) => setSetup({ ...setup, capital })} />
                <p className="rp-muted">
                  {setup.interval === '1d'
                    ? '非交易日自动顺延至下一交易日。'
                    : '分钟数据仅覆盖近期交易日，统一按北京时间推进。'}
                  新建存档将保留原有历史存档，可在「存档」中随时切换。
                </p>
                <button type="submit" disabled={busy} className="rp-primary w-full">
                  {busy ? '正在读取三市场历史数据…' : '进入所选日期'}
                </button>
              </form>
            ) : (
              <div className="max-h-[60vh] overflow-auto space-y-2">
                {saves.map((s) => (
                  <button key={s.id} className="rp-save" disabled={busy} onClick={() => void open(s.id)}>
                    <span>
                      <strong className="font-mono-num">
                        A股/美股/港股 · {s.interval === '1m' ? '分钟' : '日线'} · {s.clock}
                      </strong>
                      <small className="block rp-muted mt-0.5 font-mono-num">
                        始于 {s.start} · 初始本金折合 {formatMoney(s.capital, 'CNY')}
                      </small>
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                        s.id === initial?.id
                          ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {s.id === initial?.id ? '当前' : '切换'}
                    </span>
                  </button>
                ))}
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
  const [symbol, setSymbol] = useState(initial.stocks.find((s) => s.bars.length)!.symbol);
  const [interval, setIntervalType] = useState<KlineInterval>(initial.interval);
  const [aux, setAux] = useState<{ key: string; bars: KlineBar[] }>();
  const [limit, setLimit] = useState<number | null>(null);
  const [range, setRange] = useState<EquityRange>('1M');
  const [search, setSearch] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = 'quantsim_watch_' + game.id;
  const [watch, setWatch] = useState<string[]>(() => localStorage.getItem(key)?.split(',').filter(Boolean) ?? []);
  const minute = game.interval === '1m';
  const quotes = useMemo(() => quotesFor(game), [game]);
  const account = useMemo(() => ledger(game, live.fxRates, range), [game, live.fxRates, range]);
  const stock = game.stocks.find((s) => s.symbol === symbol) ?? game.stocks.find((s) => s.bars.length)!;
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
        const next = await api().replay<Game>(initial.id, { ...action, version: current.current.version });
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
        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[var(--amber-soft)] text-[var(--amber)] shrink-0">
          三市场 · {minute ? '分钟' : '日线'}
        </span>
        <span className="rp-muted hidden xl:inline shrink-0 whitespace-nowrap">
          {minute ? '北京时间 · A/美/港同步回放' : 'A股 · 美股 · 港股历史同步'}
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
        activeSymbol: stock.symbol,
        quotes,
        quoteOrder: Object.keys(quotes),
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
        directory: {
          getCatalog: async (params) => historicalCatalog(quotes, params),
          searchStocks: async (query, market = 'ALL') => {
            const q = query.trim().toUpperCase();
            const local = Object.values(quotes).filter(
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
        },
        setActiveTab: (t) => {
          if (t === 'history') {
            live.setTradingMode('live');
          } else {
            live.setActiveTab(t);
          }
        },
        selectSymbol: async (s, trade) => {
          if (!quotes[s]) return;
          setSymbol(s);
          setLimit(null);
          if (trade) live.setActiveTab('trade');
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
