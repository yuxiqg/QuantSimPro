import {
  ArrowUpDown,
  BarChart3,
  Briefcase,
  CandlestickChart,
  Check,
  ChevronDown,
  FileText,
  LogOut,
  Moon,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sun,
  User,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type NavTab, useTerminalStore } from '../store/terminalView';
import type { MarketStatus, MarketType } from '../types/domain';
import { formatMoney, formatSignedPercent, MARKET_META, STATUS_META } from '../utils/finance';

const NAV_ITEMS: Array<{ id: Exclude<NavTab, 'history'>; label: string; icon: typeof CandlestickChart }> = [
  { id: 'trade', label: '交易终端', icon: CandlestickChart },
  { id: 'markets', label: '行情大厅', icon: BarChart3 },
  { id: 'portfolio', label: '持仓资产', icon: Briefcase },
  { id: 'orders', label: '委托流水', icon: FileText },
];

const MARKETS_LIST: MarketType[] = ['CN', 'US', 'HK'];

export function TopBar({ onRequestReset, onDeposit }: { onRequestReset: () => void; onDeposit: () => void }) {
  const {
    activeTab,
    activeMarket,
    setActiveMarket,
    historyMode,
    setActiveTab,
    setTradingMode,
    dataMode,
    theme,
    toggleTheme,
    colorScheme,
    toggleColorScheme,
    setSearchOpen,
    setAuthModalOpen,
    user,
    logout,
    portfolio,
    indices,
    fxRates,
    orders,
  } = useTerminalStore();

  const [marketOpen, setMarketOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fundsOpen, setFundsOpen] = useState(false);
  const marketRef = useRef<HTMLDivElement>(null);
  const fundsRef = useRef<HTMLDivElement>(null);

  // Close market dropdown / funds popover on outside click
  useEffect(() => {
    if (!marketOpen && !fundsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (marketOpen && marketRef.current && !marketRef.current.contains(e.target as Node)) {
        setMarketOpen(false);
      }
      if (fundsOpen && fundsRef.current && !fundsRef.current.contains(e.target as Node)) {
        setFundsOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [marketOpen, fundsOpen]);

  // Global Alt+1 / Alt+2 / Alt+3 market switcher shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (e.key === '1') {
        e.preventDefault();
        void setActiveMarket('CN');
        setMarketOpen(false);
      } else if (e.key === '2') {
        e.preventDefault();
        void setActiveMarket('US');
        setMarketOpen(false);
      } else if (e.key === '3') {
        e.preventDefault();
        void setActiveMarket('HK');
        setMarketOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setActiveMarket]);

  const isHistory = Boolean(historyMode);
  const activeMeta = MARKET_META[activeMarket];
  const pendingCount = orders.filter((o) => o.status === 'PENDING' && o.market === activeMarket).length;

  const marketStatusOf = (m: MarketType): MarketStatus => {
    const idx = indices.find((item) => item.market === m);
    return idx?.status ?? 'CLOSED';
  };

  // Current market local equity & PnL
  const activeAccount = portfolio?.accounts[activeMarket];
  const activeLocalEquity = activeAccount
    ? activeAccount.available + activeAccount.frozen + activeAccount.marketValue
    : 0;
  const activeLocalPnl = activeAccount ? activeLocalEquity - activeAccount.initialCapital : 0;
  const activeLocalPnlPct =
    activeAccount && activeAccount.initialCapital > 0 ? (activeLocalPnl / activeAccount.initialCapital) * 100 : 0;
  const activePositionRatio =
    activeAccount && activeLocalEquity > 0 ? (activeAccount.marketValue / activeLocalEquity) * 100 : 0;

  const enterHistory = () => {
    if (isHistory) return;
    if (!user) {
      setAuthModalOpen(true);
    } else {
      setTradingMode('history');
    }
  };

  const enterLive = () => {
    if (!isHistory) return;
    setTradingMode('live');
  };

  const handleSelectMarket = (m: MarketType) => {
    setMarketOpen(false);
    if (m !== activeMarket) {
      void setActiveMarket(m);
    }
  };

  const preferenceControls = (
    <div className="px-3 py-2 space-y-2 border-b border-[var(--border-subtle)]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
          <ArrowUpDown className="w-3 h-3" /> 涨跌配色
        </span>
        <button
          type="button"
          onClick={toggleColorScheme}
          className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          {colorScheme === 'cn' ? '红涨绿跌' : '绿涨红跌'}
        </button>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
          {theme === 'dark' ? <Moon className="w-3 h-3" /> : <Sun className="w-3 h-3" />} 界面主题
        </span>
        <button
          type="button"
          onClick={toggleTheme}
          className="px-2 py-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[11px] font-medium text-[var(--text-primary)] cursor-pointer transition-colors"
        >
          {theme === 'dark' ? '深色模式' : '浅色模式'}
        </button>
      </div>
    </div>
  );

  return (
    <header
      className="sticky top-0 z-30 h-12 border-b border-[var(--border-subtle)] px-3.5 flex items-center justify-between gap-2.5 select-none relative"
      style={{
        background: isHistory
          ? 'linear-gradient(90deg, var(--amber-soft) 0%, var(--bg-shell) 24%)'
          : 'var(--bg-shell)',
      }}
    >
      {/* Subtle 2px Market Identity Ambient Line */}
      <div
        className="absolute top-0 left-0 right-0 h-[2px] pointer-events-none transition-colors"
        style={{ backgroundColor: isHistory ? 'var(--amber)' : activeMeta.accent, opacity: 0.78 }}
      />

      {/* Left: D Market Dropdown + A Compact Mode Switch + Primary Nav */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0">
        {/* Scheme D: Market Workspace Dropdown Selector */}
        <div className="relative shrink-0" ref={marketRef}>
          <button
            type="button"
            onClick={() => {
              setMarketOpen((v) => !v);
              setFundsOpen(false);
            }}
            className="h-[30px] pl-2.5 pr-2 rounded-lg text-xs font-semibold inline-flex items-center gap-2 cursor-pointer transition-all whitespace-nowrap"
            style={{
              backgroundColor: activeMeta.accentSoft,
              border: `1px solid ${activeMeta.accentBorder}`,
              color: 'var(--text-primary)',
            }}
            title="切换独立市场 (Alt+1 A股 / Alt+2 美股 / Alt+3 港股)"
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: activeMeta.accent }}
            />
            <span>{activeMeta.fullLabel}</span>
            <span className="text-[10px] font-mono-num font-bold px-1.5 py-0.5 rounded bg-black/20 dark:bg-black/30 text-[var(--text-primary)] leading-none">
              {activeMeta.currency}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[var(--text-secondary)] transition-transform ${
                marketOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {marketOpen && (
            <div
              className="absolute left-0 mt-2 w-[304px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 z-50"
              style={{ boxShadow: 'var(--shadow-popover)' }}
            >
              <div className="flex items-center justify-between px-2.5 py-1.5 text-[10.5px] text-[var(--text-muted)]">
                <span>切换独立市场空间</span>
                <span className="font-mono-num">Alt+1 / 2 / 3</span>
              </div>

              <div className="space-y-1">
                {MARKETS_LIST.map((m, idx) => {
                  const meta = MARKET_META[m];
                  const isCurrent = m === activeMarket;
                  const status = marketStatusOf(m);
                  const statusMeta = STATUS_META[status];
                  const acc = portfolio?.accounts[m];
                  const localTotal = acc ? acc.available + acc.frozen + acc.marketValue : null;
                  const localPnlPct =
                    acc && acc.initialCapital > 0
                      ? ((acc.available + acc.frozen + acc.marketValue - acc.initialCapital) / acc.initialCapital) * 100
                      : 0;

                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => handleSelectMarket(m)}
                      className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left cursor-pointer transition-colors border ${
                        isCurrent
                          ? 'bg-[var(--bg-elevated)] border-[var(--border-strong)]'
                          : 'border-transparent hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-extrabold text-white shrink-0"
                          style={{ backgroundColor: meta.accent }}
                        >
                          {m}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold text-[var(--text-primary)]">{meta.fullLabel}</span>
                            <span className="text-[10px] font-mono-num text-[var(--text-muted)]">Alt+{idx + 1}</span>
                            {isCurrent && <Check className="w-3 h-3 shrink-0" style={{ color: meta.accent }} />}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                            {!isHistory ? (
                              <>
                                <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                                <span>{statusMeta.label}</span>
                                <span>·</span>
                              </>
                            ) : null}
                            <span className="truncate">{meta.tRule}</span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right font-mono-num shrink-0">
                        {localTotal !== null && acc ? (
                          <>
                            <div className="text-xs font-bold text-[var(--text-primary)]">
                              {formatMoney(localTotal, acc.currency)}
                            </div>
                            <div
                              className={`text-[10.5px] font-semibold ${
                                localPnlPct >= 0 ? 'text-up' : 'text-down'
                              }`}
                            >
                              {formatSignedPercent(localPnlPct)}
                            </div>
                          </>
                        ) : (
                          <span className="text-[11px] font-semibold text-[var(--text-muted)]">{meta.currency}</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Scheme A: Compact Live / History Pill */}
        {dataMode === 'api' && (
          <>
            <div className="h-4 w-px bg-[var(--border-subtle)] hidden sm:block" />
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0">
              <button
                type="button"
                onClick={enterLive}
                className={`px-2.5 py-1 rounded-md text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all whitespace-nowrap ${
                  !isHistory
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                实时
              </button>
              <button
                type="button"
                onClick={enterHistory}
                className={`px-2.5 py-1 rounded-md text-[11.5px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all whitespace-nowrap ${
                  isHistory
                    ? 'bg-[var(--amber-soft)] text-[var(--amber)] ring-1 ring-inset ring-[var(--amber-border)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
                历史
              </button>
            </div>
          </>
        )}

        <div className="h-4 w-px bg-[var(--border-subtle)] hidden sm:block" />

        {/* Primary 4-Page Navigation */}
        <nav className="flex items-center gap-0.5 shrink-0">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  active
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0 opacity-80" />
                <span>{item.label}</span>
                {item.id === 'orders' && pendingCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono-num font-semibold bg-[var(--amber-soft)] text-[var(--amber)]">
                    {pendingCount}
                  </span>
                )}
                {active && (
                  <span
                    className="absolute left-2.5 right-2.5 -bottom-[9px] h-[2px] rounded-full"
                    style={{ backgroundColor: isHistory ? 'var(--amber)' : activeMeta.accent }}
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Center: Market-Scoped Search Command Bar */}
      <button
        onClick={() => setSearchOpen(true)}
        className="hidden lg:flex items-center justify-between gap-2 flex-1 max-w-[240px] min-w-[140px] h-[30px] px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)] text-[11.5px] text-[var(--text-muted)] transition-colors cursor-pointer overflow-hidden"
      >
        <span className="flex items-center gap-1.5 truncate">
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">搜 {activeMeta.label} 代码 / 名称</span>
        </span>
        <kbd className="text-[10px] font-mono-num px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] whitespace-nowrap shrink-0">
          Ctrl K
        </kbd>
      </button>

      {/* Right: Current Market Equity Pill + Multi-Market Reference Popover + Account Menu */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={() => setSearchOpen(true)}
          className="lg:hidden w-[30px] h-[30px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] grid place-items-center cursor-pointer"
          title={`搜索${activeMeta.label} (Ctrl+K)`}
        >
          <Search className="w-3.5 h-3.5" />
        </button>

        {/* Active Market Equity Pill + Popover */}
        {user && portfolio && activeAccount && (
          <div className="relative" ref={fundsRef}>
            <button
              type="button"
              onClick={() => {
                setFundsOpen((v) => !v);
                setMarketOpen(false);
              }}
              className={`h-[30px] px-2.5 rounded-lg border transition-colors cursor-pointer flex items-center gap-2 ${
                fundsOpen
                  ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
              }`}
              title={`查看${activeMeta.label}资金明细与充值`}
            >
              <span className="hidden md:inline text-[10.5px] text-[var(--text-muted)]">
                {activeMeta.label}资产
              </span>
              <span className="text-xs font-bold font-mono-num text-[var(--text-primary)]">
                {formatMoney(activeLocalEquity, activeAccount.currency)}
              </span>
              <span
                className={`hidden sm:inline text-[10.5px] font-bold font-mono-num px-1.5 py-0.5 rounded ${
                  activeLocalPnl >= 0 ? 'text-up bg-up-soft' : 'text-down bg-down-soft'
                }`}
              >
                {formatSignedPercent(activeLocalPnlPct)}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[var(--text-muted)] transition-transform ${
                  fundsOpen ? 'rotate-180 text-[var(--text-primary)]' : ''
                }`}
              />
            </button>

            {fundsOpen && (
              <div
                className="absolute right-0 mt-2 w-[316px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] z-50 overflow-hidden"
                style={{ boxShadow: 'var(--shadow-popover)' }}
              >
                {/* Active Market Focus Header */}
                <div className="px-3.5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: activeMeta.accent }} />
                      {activeMeta.fullLabel}账户 ({activeAccount.currency})
                    </span>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      {isHistory ? '历史模式' : '实时模式'}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between mt-1.5 gap-2">
                    <span className="text-lg font-bold font-mono-num tracking-tight text-[var(--text-primary)]">
                      {formatMoney(activeLocalEquity, activeAccount.currency)}
                    </span>
                    <span
                      className={`text-[11px] font-bold font-mono-num ${
                        activeLocalPnl >= 0 ? 'text-up' : 'text-down'
                      }`}
                    >
                      {formatMoney(activeLocalPnl, activeAccount.currency, true)} (
                      {formatSignedPercent(activeLocalPnlPct)})
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 mt-2.5 pt-2 border-t border-[var(--border-subtle)] text-[11px] font-mono-num">
                    <div>
                      <div className="text-[9.5px] font-sans text-[var(--text-muted)]">可用现金</div>
                      <div className="text-[var(--text-primary)] font-medium mt-0.5">
                        {formatMoney(activeAccount.available, activeAccount.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9.5px] font-sans text-[var(--text-muted)]">挂单冻结</div>
                      <div
                        className={`mt-0.5 ${
                          activeAccount.frozen > 0 ? 'text-[var(--amber)] font-medium' : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {formatMoney(activeAccount.frozen, activeAccount.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[9.5px] font-sans text-[var(--text-muted)]">持仓市值 ({activePositionRatio.toFixed(0)}%)</div>
                      <div className="text-[var(--text-secondary)] mt-0.5">
                        {formatMoney(activeAccount.marketValue, activeAccount.currency)}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Other Markets Quick Switch + Combined Reference */}
                <div className="p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between px-1 text-[10.5px] text-[var(--text-muted)]">
                    <span>其他独立市场（点击切换）</span>
                    <span className="font-mono-num">
                      USD {fxRates.USD.toFixed(2)} · HKD {fxRates.HKD.toFixed(2)}
                    </span>
                  </div>
                  {MARKETS_LIST.filter((m) => m !== activeMarket).map((m) => {
                    const acc = portfolio.accounts[m];
                    const meta = MARKET_META[m];
                    const totalLocal = acc.available + acc.frozen + acc.marketValue;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setFundsOpen(false);
                          void setActiveMarket(m);
                        }}
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] px-2.5 py-2 flex items-center justify-between text-left cursor-pointer transition-colors"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="text-[10px] font-bold px-1.5 py-0.5 rounded"
                            style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                          >
                            {meta.label}
                          </span>
                          <span className="text-[10.5px] text-[var(--text-muted)]">
                            可用 {formatMoney(acc.available, acc.currency)}
                          </span>
                        </div>
                        <span className="text-xs font-bold font-mono-num text-[var(--text-primary)]">
                          {formatMoney(totalLocal, acc.currency)}
                        </span>
                      </button>
                    );
                  })}

                  <div className="flex items-center justify-between px-1.5 pt-1.5 text-[11px] text-[var(--text-muted)]">
                    <span>三市场折合参考总资产</span>
                    <strong className="font-mono-num text-[var(--text-secondary)]">
                      {formatMoney(portfolio.totalEquityCny, 'CNY')}
                    </strong>
                  </div>
                </div>

                {/* Deposit CTA */}
                <div className="px-2.5 py-2 border-t border-[var(--border-subtle)] bg-[var(--bg-shell)]">
                  <button
                    type="button"
                    onClick={() => {
                      setFundsOpen(false);
                      onDeposit();
                    }}
                    className="w-full h-8 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    style={{
                      backgroundColor: isHistory ? 'var(--amber-soft)' : 'var(--accent-soft)',
                      color: isHistory ? 'var(--amber)' : 'var(--accent)',
                    }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {isHistory ? `历史${activeMeta.label}充值` : `${activeMeta.label}账户充值`}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Account & Preferences Menu */}
        {user ? (
          <div className="relative">
            <button
              onClick={() => setMenuOpen((v) => !v)}
              className="h-[30px] pl-1 pr-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <div className="w-5.5 h-5.5 rounded-full bg-gradient-to-br from-blue-500 to-cyan-500 text-white text-[10.5px] font-bold flex items-center justify-center">
                {user.username.slice(0, 1).toUpperCase()}
              </div>
              <span className="hidden md:inline text-xs font-medium text-[var(--text-primary)] max-w-28 truncate">
                {user.username}
              </span>
              <ChevronDown className="w-3 h-3 text-[var(--text-muted)]" />
            </button>

            {menuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                <div
                  className="absolute right-0 mt-2 w-60 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1.5 z-50 text-xs"
                  style={{ boxShadow: 'var(--shadow-popover)' }}
                >
                  <div className="px-3 py-2 border-b border-[var(--border-subtle)]">
                    <div className="font-semibold text-[var(--text-primary)]">{user.username}</div>
                    <div className="text-[11px] text-[var(--text-muted)] truncate">{user.email}</div>
                  </div>
                  {preferenceControls}
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      onRequestReset();
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
                    <span>{isHistory ? '重置历史资金' : '重置实时盘资金'}</span>
                  </button>
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      setAuthModalOpen(true);
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <User className="w-3.5 h-3.5 text-blue-400" />
                    <span>切换 / 注册账号</span>
                  </button>
                  <button
                    onClick={() => {
                      setMenuOpen(false);
                      logout();
                    }}
                    className="w-full px-3 py-2 flex items-center gap-2 text-rose-400 hover:bg-[var(--bg-subtle)] cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>退出登录</span>
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <div className="relative">
              <button
                onClick={() => setMenuOpen((v) => !v)}
                className="w-[30px] h-[30px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] grid place-items-center cursor-pointer"
                title="显示偏好（主题 / 涨跌配色）"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                  <div
                    className="absolute right-0 mt-2 w-56 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] py-1 z-50 text-xs"
                    style={{ boxShadow: 'var(--shadow-popover)' }}
                  >
                    {preferenceControls}
                  </div>
                </>
              )}
            </div>
            <button
              onClick={() => setAuthModalOpen(true)}
              className="h-[30px] px-3 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-white text-xs font-semibold cursor-pointer transition-colors"
            >
              登录 / 注册
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
