import {
  ArrowUpDown,
  BarChart3,
  Briefcase,
  CandlestickChart,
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
import type { MarketType } from '../types/domain';
import { formatMoney, formatSignedPercent, MARKET_META } from '../utils/finance';

const NAV_ITEMS: Array<{ id: Exclude<NavTab, 'history'>; label: string; icon: typeof CandlestickChart }> = [
  { id: 'trade', label: '交易终端', icon: CandlestickChart },
  { id: 'markets', label: '行情大厅', icon: BarChart3 },
  { id: 'portfolio', label: '持仓资产', icon: Briefcase },
  { id: 'orders', label: '委托流水', icon: FileText },
];

export function TopBar({ onRequestReset, onDeposit }: { onRequestReset: () => void; onDeposit: () => void }) {
  const {
    activeTab,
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
    fxRates,
    orders,
  } = useTerminalStore();

  const [menuOpen, setMenuOpen] = useState(false);
  const [fundsOpen, setFundsOpen] = useState(false);
  const fundsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!fundsOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (fundsRef.current && !fundsRef.current.contains(e.target as Node)) {
        setFundsOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [fundsOpen]);

  const isHistory = Boolean(historyMode);
  const pendingCount = orders.filter((o) => o.status === 'PENDING').length;

  const visibleMarkets: MarketType[] = ['CN', 'US', 'HK'];
  const positionRatio =
    portfolio && portfolio.totalEquityCny > 0
      ? (portfolio.totalMarketValueCny / portfolio.totalEquityCny) * 100
      : 0;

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
      className="sticky top-0 z-30 h-12 border-b border-[var(--border-subtle)] px-3.5 flex items-center justify-between gap-3 select-none"
      style={{
        background: isHistory
          ? 'linear-gradient(90deg, var(--amber-soft) 0%, var(--bg-shell) 24%)'
          : 'var(--bg-shell)',
      }}
    >
      {/* Left: Mode Switch + Primary Nav (No duplicate brand logo) */}
      <div className="flex items-center gap-3 min-w-0 shrink-0">
        {dataMode === 'api' && (
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] shrink-0">
            <button
              type="button"
              onClick={enterLive}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all whitespace-nowrap ${
                !isHistory
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              实时盘
            </button>
            <button
              type="button"
              onClick={enterHistory}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all whitespace-nowrap ${
                isHistory
                  ? 'bg-[var(--amber-soft)] text-[var(--amber)] ring-1 ring-inset ring-[var(--amber-border)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
              历史炒股
            </button>
          </div>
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
                    style={{ backgroundColor: isHistory ? 'var(--amber)' : 'var(--accent)' }}
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Center: Clean Search Command Bar */}
      <button
        onClick={() => setSearchOpen(true)}
        className="hidden md:flex items-center justify-between gap-2 flex-1 max-w-[260px] min-w-[140px] h-[30px] px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--border-strong)] text-[11.5px] text-[var(--text-muted)] transition-colors cursor-pointer overflow-hidden"
      >
        <span className="flex items-center gap-1.5 truncate">
          <Search className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">搜索代码 / 名称</span>
        </span>
        <kbd className="text-[10px] font-mono-num px-1.5 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] whitespace-nowrap shrink-0">
          Ctrl K
        </kbd>
      </button>

      {/* Right: Streamlined Equity Popover + Account Menu */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          onClick={() => setSearchOpen(true)}
          className="md:hidden w-[30px] h-[30px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] grid place-items-center cursor-pointer"
          title="搜索股票 (Ctrl+K)"
        >
          <Search className="w-3.5 h-3.5" />
        </button>

        {/* Total Equity Pill + Multi-Market Funds Popover */}
        {user && portfolio && (
          <div className="relative" ref={fundsRef}>
            <button
              type="button"
              onClick={() => setFundsOpen((v) => !v)}
              className={`h-[30px] px-2.5 rounded-lg border transition-colors cursor-pointer flex items-center gap-2 ${
                fundsOpen
                  ? 'border-[var(--border-strong)] bg-[var(--bg-subtle)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
              }`}
              title="查看各市场资金明细与充值"
            >
              <span className="hidden md:inline text-[10.5px] text-[var(--text-muted)]">总资产</span>
              <span className="text-xs font-bold font-mono-num text-[var(--text-primary)]">
                {formatMoney(portfolio.totalEquityCny, 'CNY')}
              </span>
              <span
                className={`hidden sm:inline text-[10.5px] font-bold font-mono-num px-1.5 py-0.5 rounded ${
                  portfolio.totalPnlCny >= 0 ? 'text-up bg-up-soft' : 'text-down bg-down-soft'
                }`}
              >
                {formatSignedPercent(portfolio.totalPnlPercent)}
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
                {/* Popover Header */}
                <div className="px-3.5 py-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">
                      {isHistory ? '历史炒股折合总资产 (CNY)' : '实时盘折合总资产 (CNY)'}
                    </span>
                    <span className="font-mono-num text-[10px] text-[var(--text-muted)]">
                      USD {fxRates.USD.toFixed(2)} · HKD {fxRates.HKD.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between mt-1.5 gap-2">
                    <span className="text-lg font-bold font-mono-num tracking-tight text-[var(--text-primary)]">
                      {formatMoney(portfolio.totalEquityCny, 'CNY')}
                    </span>
                    <span
                      className={`text-[11px] font-bold font-mono-num ${
                        portfolio.totalPnlCny >= 0 ? 'text-up' : 'text-down'
                      }`}
                    >
                      {formatMoney(portfolio.totalPnlCny, 'CNY', true)} (
                      {formatSignedPercent(portfolio.totalPnlPercent)})
                    </span>
                  </div>
                  <div className="flex items-center justify-between mt-1.5 text-[11px] text-[var(--text-muted)]">
                    <span>
                      今日盈亏{' '}
                      <strong
                        className={`font-mono-num ${portfolio.todayPnlCny >= 0 ? 'text-up' : 'text-down'}`}
                      >
                        {formatMoney(portfolio.todayPnlCny, 'CNY', true)}
                      </strong>
                    </span>
                    <span>
                      总仓位{' '}
                      <strong className="font-mono-num text-[var(--text-secondary)]">
                        {positionRatio.toFixed(1)}%
                      </strong>
                    </span>
                  </div>
                </div>

                {/* Per-Market Balances (All 3 Markets in Both Modes) */}
                <div className="p-2.5 space-y-1.5">
                  {visibleMarkets.map((m) => {
                    const acc = portfolio.accounts[m];
                    const meta = MARKET_META[m];
                    const totalLocal = acc.available + acc.frozen + acc.marketValue;
                    return (
                      <div
                        key={m}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded"
                              style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                            >
                              {meta.label}
                            </span>
                            <span className="text-[10.5px] font-mono-num text-[var(--text-muted)]">
                              {acc.currency}
                            </span>
                          </div>
                          <span className="text-xs font-bold font-mono-num text-[var(--text-primary)]">
                            {formatMoney(totalLocal, acc.currency)}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 mt-2 pt-1.5 border-t border-[var(--border-subtle)] text-[11px] font-mono-num">
                          <div>
                            <div className="text-[9.5px] font-sans text-[var(--text-muted)]">可用现金</div>
                            <div className="text-[var(--text-primary)] font-medium mt-0.5">
                              {formatMoney(acc.available, acc.currency)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9.5px] font-sans text-[var(--text-muted)]">挂单冻结</div>
                            <div
                              className={`mt-0.5 ${
                                acc.frozen > 0 ? 'text-[var(--amber)] font-medium' : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {formatMoney(acc.frozen, acc.currency)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9.5px] font-sans text-[var(--text-muted)]">持仓市值</div>
                            <div className="text-[var(--text-secondary)] mt-0.5">
                              {formatMoney(acc.marketValue, acc.currency)}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Single Deposit CTA */}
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
                    {isHistory ? '历史充值' : '账户充值'}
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
