import { ArrowUpRight, PieChart, Plus, RotateCcw, Wallet } from 'lucide-react';
import { useState } from 'react';
import { useTerminalStore } from '../store/terminalView';
import type { EquityPoint, EquityRange, MarketType } from '../types/domain';
import { formatMoney, formatPrice, formatSignedPercent, MARKET_META } from '../utils/finance';

function EquityCurveChart({ points, initialEquityCny }: { points: EquityPoint[]; initialEquityCny: number }) {
  const { historyMode } = useTerminalStore();
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (!points || points.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center text-xs text-[var(--text-muted)]">暂无收益曲线数据</div>
    );
  }

  const series: EquityPoint[] =
    points.length === 1
      ? [
          {
            date: '初始本金',
            portfolioValue: initialEquityCny,
            portfolioReturnPct: 0,
            benchmarkReturnPct: 0,
          },
          points[0],
        ]
      : points;

  const width = 760;
  const height = 220;
  const padL = 48;
  const padR = 16;
  const padT = 16;
  const padB = 26;

  const allVals = series.flatMap((p) => [p.portfolioReturnPct, p.benchmarkReturnPct, 0]);
  const minVal = Math.min(...allVals) - 0.8;
  const maxVal = Math.max(...allVals) + 0.8;
  const range = maxVal - minVal || 1;

  const toX = (idx: number) => padL + (idx / (series.length - 1)) * (width - padL - padR);
  const toY = (val: number) => padT + ((maxVal - val) / range) * (height - padT - padB);

  const portfolioLine = series.map((p, i) => `${toX(i).toFixed(1)},${toY(p.portfolioReturnPct).toFixed(1)}`).join(' ');
  const benchLine = series.map((p, i) => `${toX(i).toFixed(1)},${toY(p.benchmarkReturnPct).toFixed(1)}`).join(' ');
  const areaPath = `M ${toX(0).toFixed(1)},${toY(0).toFixed(1)} L ${portfolioLine.replace(/ /g, ' L ')} L ${toX(
    series.length - 1
  ).toFixed(1)},${toY(0).toFixed(1)} Z`;

  const zeroY = toY(0);
  const gridTicks = [maxVal, (maxVal + minVal) / 2, minVal];
  const activePoint = hoverIdx !== null && series[hoverIdx] ? series[hoverIdx] : series[series.length - 1];
  const lineColor = historyMode ? '#f59e0b' : '#3b82f6';

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <span className="w-3 h-0.5 inline-block rounded" style={{ backgroundColor: lineColor }} />
            账户组合收益率：
            <strong className={`font-mono-num ${activePoint.portfolioReturnPct >= 0 ? 'text-up' : 'text-down'}`}>
              {formatSignedPercent(activePoint.portfolioReturnPct)}
            </strong>
          </span>
          <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <span className="w-3 h-0.5 bg-slate-400 inline-block rounded" />
            {historyMode ? '盈亏平衡线：' : '沪深300基准：'}
            <strong className="font-mono-num text-[var(--text-secondary)]">
              {formatSignedPercent(activePoint.benchmarkReturnPct)}
            </strong>
          </span>
        </div>
        <div className="text-[11px] font-mono-num text-[var(--text-muted)]">
          {activePoint.date} · 总资产 {formatMoney(activePoint.portfolioValue, 'CNY')}
        </div>
      </div>

      <div className="w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-56 select-none"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = ((e.clientX - rect.left) / rect.width) * width;
            const ratio = Math.max(0, Math.min(1, (relX - padL) / (width - padL - padR)));
            setHoverIdx(Math.round(ratio * (series.length - 1)));
          }}
        >
          <defs>
            <linearGradient id="eqGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={lineColor} stopOpacity="0.28" />
              <stop offset="100%" stopColor={lineColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal Grid */}
          {gridTicks.map((val, i) => {
            const y = toY(val);
            return (
              <g key={i}>
                <line x1={padL} y1={y} x2={width - padR} y2={y} stroke="var(--border-subtle)" strokeWidth="1" />
                <text
                  x={padL - 8}
                  y={y + 3}
                  textAnchor="end"
                  fill="var(--text-muted)"
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {val > 0 ? `+${val.toFixed(1)}%` : `${val.toFixed(1)}%`}
                </text>
              </g>
            );
          })}

          {/* Zero Baseline */}
          <line
            x1={padL}
            y1={zeroY}
            x2={width - padR}
            y2={zeroY}
            stroke="var(--border-strong)"
            strokeDasharray="3 3"
            strokeWidth="1"
          />

          {/* Fill & Lines */}
          <path d={areaPath} fill="url(#eqGrad)" />
          <polyline fill="none" stroke="#94a3b8" strokeWidth="1.5" strokeDasharray="4 3" points={benchLine} />
          <polyline fill="none" stroke={lineColor} strokeWidth="2.2" strokeLinejoin="round" points={portfolioLine} />

          {/* X Axis Labels */}
          {Array.from(new Set([0, Math.floor(series.length / 2), series.length - 1])).map((idx) => (
            <text
              key={idx}
              x={toX(idx)}
              y={height - 6}
              textAnchor={idx === 0 ? 'start' : idx === series.length - 1 ? 'end' : 'middle'}
              fill="var(--text-muted)"
              fontSize="10"
              fontFamily="JetBrains Mono, monospace"
            >
              {series[idx].date}
            </text>
          ))}

          {/* Hover Marker */}
          {hoverIdx !== null && series[hoverIdx] && (
            <g>
              <line
                x1={toX(hoverIdx)}
                y1={padT}
                x2={toX(hoverIdx)}
                y2={height - padB}
                stroke="var(--border-strong)"
                strokeWidth="1"
              />
              <circle
                cx={toX(hoverIdx)}
                cy={toY(series[hoverIdx].portfolioReturnPct)}
                r="4"
                fill={lineColor}
                stroke="#ffffff"
                strokeWidth="1.5"
              />
            </g>
          )}
        </svg>
      </div>
    </div>
  );
}

export function PortfolioPage({
  onRequestReset,
  onDeposit,
}: {
  onRequestReset: () => void;
  onDeposit?: () => void;
}) {
  const { historyMode, portfolio, positions, fxRates, equityRange, setEquityRange, equityCurve, selectSymbol } =
    useTerminalStore();

  if (!portfolio) {
    return (
      <div className="max-w-[1480px] mx-auto p-6 text-center text-sm text-[var(--text-muted)]">
        请先登录或等待资产数据加载完成...
      </div>
    );
  }

  const isHistory = Boolean(historyMode);
  const totalPnlUp = portfolio.totalPnlCny >= 0;
  const todayPnlUp = portfolio.todayPnlCny >= 0;
  const positionRatio =
    portfolio.totalEquityCny > 0 ? (portfolio.totalMarketValueCny / portfolio.totalEquityCny) * 100 : 0;

  const visibleMarkets: MarketType[] = ['CN', 'US', 'HK'];
  const totalFrozenCny = visibleMarkets.reduce(
    (sum, m) => sum + portfolio.accounts[m].frozen * fxRates[portfolio.accounts[m].currency],
    0
  );
  const totalAvailableCny = Math.max(0, portfolio.totalCashCny - totalFrozenCny);

  return (
    <div className="max-w-[1480px] w-full mx-auto p-4 space-y-3.5">
      {/* Hero Equity Strip */}
      <div
        className="rounded-xl border border-[var(--border-subtle)] px-5 py-4 flex flex-wrap items-center justify-between gap-4"
        style={{
          background: 'linear-gradient(135deg, var(--bg-surface) 0%, var(--bg-elevated) 100%)',
        }}
      >
        <div>
          <div className="text-[11.5px] text-[var(--text-muted)]">
            {isHistory
              ? `历史炒股折合总资产 (CNY) · 参考汇率 USD/CNY ${fxRates.USD.toFixed(2)} · HKD/CNY ${fxRates.HKD.toFixed(2)}`
              : `折合总资产 (CNY) · 参考汇率 USD/CNY ${fxRates.USD.toFixed(2)} · HKD/CNY ${fxRates.HKD.toFixed(2)}`}
          </div>
          <div className="flex flex-wrap items-baseline gap-3 mt-1.5">
            <span className="text-3xl font-extrabold font-mono-num tracking-tight text-[var(--text-primary)]">
              {formatMoney(portfolio.totalEquityCny, 'CNY')}
            </span>
            <span
              className={`text-xs font-bold font-mono-num px-2.5 py-1 rounded-md ${
                totalPnlUp ? 'text-up bg-up-soft' : 'text-down bg-down-soft'
              }`}
            >
              累计 {formatMoney(portfolio.totalPnlCny, 'CNY', true)} ({formatSignedPercent(portfolio.totalPnlPercent)})
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onDeposit && (
            <button
              onClick={onDeposit}
              className="inline-flex items-center gap-1.5 h-8.5 px-3.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors"
              style={{
                backgroundColor: isHistory ? 'var(--amber-soft)' : 'var(--accent-soft)',
                color: isHistory ? 'var(--amber)' : 'var(--accent)',
              }}
            >
              <Plus className="w-3.5 h-3.5" />
              {isHistory ? '历史充值' : '账户充值'}
            </button>
          )}
          <button
            onClick={onRequestReset}
            className="inline-flex items-center gap-1.5 h-8.5 px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
            {isHistory ? '重置历史资金' : '重置账户'}
          </button>
        </div>
      </div>

      {/* 4 Primary KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[11px] text-[var(--text-muted)]">今日盈亏</div>
          <div className={`text-[22px] font-bold font-mono-num tracking-tight mt-1.5 ${todayPnlUp ? 'text-up' : 'text-down'}`}>
            {formatMoney(portfolio.todayPnlCny, 'CNY', true)}
          </div>
          <div className={`text-[11px] font-semibold font-mono-num mt-1 ${todayPnlUp ? 'text-up' : 'text-down'}`}>
            当日回报 {formatSignedPercent(portfolio.todayPnlPercent)}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[11px] text-[var(--text-muted)]">持仓总市值 / 仓位</div>
          <div className="text-[22px] font-bold font-mono-num tracking-tight text-[var(--text-primary)] mt-1.5">
            {formatMoney(portfolio.totalMarketValueCny, 'CNY')}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div className="flex-1 h-1.5 rounded-full bg-[var(--bg-input)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.min(100, positionRatio)}%`,
                  backgroundColor: isHistory ? 'var(--amber)' : 'var(--accent)',
                }}
              />
            </div>
            <span className="text-[11px] font-mono-num text-[var(--text-secondary)]">
              {positionRatio.toFixed(1)}%
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[11px] text-[var(--text-muted)]">折合可用现金 (CNY)</div>
          <div className="text-[22px] font-bold font-mono-num tracking-tight text-[var(--text-primary)] mt-1.5">
            {formatMoney(totalAvailableCny, 'CNY')}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] font-mono-num mt-1">
            挂单冻结 {formatMoney(totalFrozenCny, 'CNY')}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[11px] text-[var(--text-muted)]">累计投入本金 (CNY)</div>
          <div className="text-[22px] font-bold font-mono-num tracking-tight text-[var(--text-primary)] mt-1.5">
            {formatMoney(portfolio.initialEquityCny, 'CNY')}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">三大市场独立记账</div>
        </div>
      </div>

      {/* Equity Curve + Sub-Accounts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {/* Equity Curve */}
        <div className="lg:col-span-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2 text-[13px] font-bold text-[var(--text-primary)]">
              <PieChart className="w-4 h-4 text-[var(--accent)]" />
              账户收益曲线对比
            </div>
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)]">
              {(['7D', '1M', '3M', 'ALL'] as EquityRange[]).map((r) => (
                <button
                  key={r}
                  onClick={() => setEquityRange(r)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                    equityRange === r
                      ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <EquityCurveChart points={equityCurve} initialEquityCny={portfolio.initialEquityCny} />
        </div>

        {/* Multi-Market Cash Sub-Accounts */}
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-[13px] font-bold text-[var(--text-primary)]">
            <Wallet className="w-4 h-4 text-[var(--accent)]" />
            分市场资金账户
          </div>

          <div className="space-y-2.5 flex-1">
            {visibleMarkets.map((m) => {
              const acc = portfolio.accounts[m];
              const meta = MARKET_META[m];
              const totalLocal = acc.available + acc.frozen + acc.marketValue;
              return (
                <div
                  key={m}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className="text-[10px] font-bold px-1.5 py-0.5 rounded"
                        style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                      >
                        {meta.label}账户
                      </span>
                      <span className="text-[11px] font-mono-num text-[var(--text-muted)]">{acc.currency}</span>
                    </div>
                    <span className="text-xs font-bold font-mono-num text-[var(--text-primary)]">
                      {formatMoney(totalLocal, acc.currency)}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--border-subtle)] text-[11px] font-mono-num">
                    <div>
                      <div className="text-[10px] text-[var(--text-muted)] font-sans">可用现金</div>
                      <div className="text-[var(--text-primary)] font-medium mt-0.5">
                        {formatMoney(acc.available, acc.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[var(--text-muted)] font-sans">挂单冻结</div>
                      <div className={`mt-0.5 ${acc.frozen > 0 ? 'text-[var(--amber)] font-medium' : 'text-[var(--text-muted)]'}`}>
                        {formatMoney(acc.frozen, acc.currency)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[var(--text-muted)] font-sans">证券市值</div>
                      <div className="text-[var(--text-secondary)] mt-0.5">
                        {formatMoney(acc.marketValue, acc.currency)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Positions Detail Table */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <h2 className="text-[13px] font-bold text-[var(--text-primary)]">持仓明细 ({positions.length})</h2>
          <span className="text-[11px] text-[var(--text-muted)]">点击标的直达交易终端</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-[10.5px] text-[var(--text-muted)] bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)]">
              <tr>
                <th className="py-2 pl-4 pr-3 text-left font-semibold">股票名称 / 市场</th>
                <th className="py-2 px-3 text-right font-semibold">总持仓 / 可卖</th>
                <th className="py-2 px-3 text-right font-semibold">持仓成本</th>
                <th className="py-2 px-3 text-right font-semibold">实时现价</th>
                <th className="py-2 px-3 text-right font-semibold">持仓市值</th>
                <th className="py-2 px-3 text-right font-semibold">浮动盈亏</th>
                <th className="py-2 px-3 text-right font-semibold">今日盈亏</th>
                <th className="py-2 px-3 text-right font-semibold">仓位占比</th>
                <th className="py-2 pl-3 pr-4 text-right font-semibold">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] font-mono-num">
              {positions.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 text-center font-sans text-[var(--text-muted)]">
                    当前为空仓状态，前往「交易终端」或「行情大厅」买入你的第一笔仓位。
                  </td>
                </tr>
              ) : (
                positions.map((pos) => {
                  const meta = MARKET_META[pos.market];
                  const up = pos.unrealizedPnl >= 0;
                  const todayUp = pos.todayPnl >= 0;
                  return (
                    <tr
                      key={pos.symbol}
                      onClick={() => selectSymbol(pos.symbol, true)}
                      className="hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 pl-4 pr-3 font-sans">
                        <div className="flex items-center gap-2">
                          <span
                            className="text-[10px] font-bold px-1.5 py-0.5 rounded"
                            style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                          >
                            {meta.shortLabel}
                          </span>
                          <div>
                            <div className="font-semibold text-[var(--text-primary)]">{pos.name}</div>
                            <div className="text-[10px] font-mono-num text-[var(--text-muted)]">{pos.symbol}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="text-[var(--text-primary)] font-semibold">{pos.quantity.toLocaleString()}</div>
                        <div className="text-[10px] text-[var(--text-muted)]">
                          可卖 {pos.availableQuantity.toLocaleString()}
                          {pos.quantity > pos.availableQuantity && (
                            <span className="ml-1 text-[var(--amber)]">
                              (冻 {(pos.quantity - pos.availableQuantity).toLocaleString()})
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                        {formatPrice(pos.avgCost, pos.market)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-[var(--text-primary)]">
                        {formatPrice(pos.currentPrice, pos.market)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-[var(--text-primary)]">
                        {formatMoney(pos.marketValue, pos.currency)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-semibold ${up ? 'text-up' : 'text-down'}`}>
                        <div>{formatMoney(pos.unrealizedPnl, pos.currency, true)}</div>
                        <div className="text-[10px]">{formatSignedPercent(pos.unrealizedPnlPercent)}</div>
                      </td>
                      <td className={`py-2.5 px-3 text-right ${todayUp ? 'text-up' : 'text-down'}`}>
                        {formatMoney(pos.todayPnl, pos.currency, true)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-12 h-1.5 rounded-full bg-[var(--bg-input)] overflow-hidden hidden sm:block">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.min(100, pos.weightPercent)}%`,
                                backgroundColor: isHistory ? 'var(--amber)' : 'var(--accent)',
                              }}
                            />
                          </div>
                          <span>{pos.weightPercent.toFixed(1)}%</span>
                        </div>
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right font-sans">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            selectSymbol(pos.symbol, true);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white text-[11px] font-semibold cursor-pointer transition-colors"
                        >
                          交易 <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
