import { XCircle } from 'lucide-react';
import { useState } from 'react';
import { useTerminalStore } from '../store/terminalView';
import type { MarketType, OrderStatus } from '../types/domain';
import { formatDateTimeShort, formatMoney, formatPrice, MARKET_META } from '../utils/finance';

const STATUS_BADGE: Record<OrderStatus, { label: string; className: string }> = {
  PENDING: { label: '挂单中', className: 'bg-[var(--amber-soft)] text-[var(--amber)]' },
  FILLED: { label: '已成交', className: 'bg-down-soft text-down' },
  CANCELLED: { label: '已撤单', className: 'bg-slate-500/20 text-slate-400' },
  REJECTED: { label: '已拒绝', className: 'bg-rose-500/15 text-rose-400' },
};

export function OrdersPage() {
  const { orders, trades, cashFlows, portfolio, fxRates, cancelOrder, selectSymbol } =
    useTerminalStore();
  const [subTab, setSubTab] = useState<'orders' | 'trades' | 'cashflows'>('orders');
  const [statusFilter, setStatusFilter] = useState<OrderStatus | 'ALL'>('ALL');
  const [marketFilter, setMarketFilter] = useState<MarketType | 'ALL'>('ALL');

  const filteredOrders = orders.filter((o) => {
    if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
    if (marketFilter !== 'ALL' && o.market !== marketFilter) return false;
    return true;
  });

  const filteredTrades = trades.filter((t) => marketFilter === 'ALL' || t.market === marketFilter);
  const filteredFlows = cashFlows.filter((cf) => {
    if (marketFilter === 'ALL') return true;
    return cf.currency === MARKET_META[marketFilter].currency;
  });

  const pendingCount = orders.filter((o) => o.status === 'PENDING').length;
  const totalFrozenCny = portfolio
    ? (['CN', 'US', 'HK'] as MarketType[]).reduce(
        (sum, m) => sum + portfolio.accounts[m].frozen * fxRates[portfolio.accounts[m].currency],
        0
      )
    : 0;
  const totalFeesCny = trades.reduce((sum, t) => sum + t.fee * fxRates[t.currency], 0);
  const tradesByMkt = {
    CN: trades.filter((t) => t.market === 'CN').length,
    US: trades.filter((t) => t.market === 'US').length,
    HK: trades.filter((t) => t.market === 'HK').length,
  };

  return (
    <div className="max-w-[1480px] w-full mx-auto p-4 space-y-3.5">
      {/* Top 3 Summary KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[11px] text-[var(--text-muted)]">待成交挂单</div>
          <div className="text-[22px] font-bold font-mono-num text-[var(--amber)] mt-1">{pendingCount} 笔</div>
          <div className="text-[11px] text-[var(--text-muted)] font-mono-num mt-1">
            冻结资金折合 {formatMoney(totalFrozenCny, 'CNY')}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[11px] text-[var(--text-muted)]">累计成交笔数</div>
          <div className="text-[22px] font-bold font-mono-num text-[var(--text-primary)] mt-1">
            {trades.length} 笔
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">
            A股 {tradesByMkt.CN} · 美股 {tradesByMkt.US} · 港股 {tradesByMkt.HK}
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="text-[11px] text-[var(--text-muted)]">累计佣金 / 税费（折合 CNY）</div>
          <div className="text-[22px] font-bold font-mono-num text-[var(--text-primary)] mt-1">
            {formatMoney(totalFeesCny, 'CNY')}
          </div>
          <div className="text-[11px] text-[var(--text-muted)] mt-1">按三市场真实费率模型计算</div>
        </div>
      </div>

      {/* Main Orders / Trades / CashFlows Panel */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 border-b border-[var(--border-subtle)]">
          <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)]">
            <button
              onClick={() => setSubTab('orders')}
              className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                subTab === 'orders'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              全部委托 ({orders.length})
            </button>
            <button
              onClick={() => setSubTab('trades')}
              className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                subTab === 'trades'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              成交明细 ({trades.length})
            </button>
            <button
              onClick={() => setSubTab('cashflows')}
              className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
                subTab === 'cashflows'
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              资金流水 ({cashFlows.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {subTab === 'orders' && (
              <div className="flex items-center gap-1 text-[11px]">
                {(['ALL', 'PENDING', 'FILLED', 'CANCELLED'] as const).map((st) => (
                  <button
                    key={st}
                    onClick={() => setStatusFilter(st)}
                    className={`px-2 py-1 rounded cursor-pointer transition-colors ${
                      statusFilter === st
                        ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-semibold'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {st === 'ALL' ? '全部状态' : STATUS_BADGE[st].label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1">
              {(['ALL', 'CN', 'US', 'HK'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setMarketFilter(m)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                    marketFilter === m
                      ? 'bg-[var(--accent)] text-white'
                      : 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {m === 'ALL' ? '全部市场' : MARKET_META[m].label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          {subTab === 'orders' && (
            <table className="w-full text-xs">
              <thead className="text-[10.5px] text-[var(--text-muted)] bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] whitespace-nowrap">
                <tr>
                  <th className="py-2 pl-4 pr-3 text-left font-semibold">委托时间</th>
                  <th className="py-2 px-3 text-left font-semibold">股票标的</th>
                  <th className="py-2 px-3 text-center font-semibold">方向 / 类型</th>
                  <th className="py-2 px-3 text-right font-semibold">委托价</th>
                  <th className="py-2 px-3 text-right font-semibold">成交均价</th>
                  <th className="py-2 px-3 text-right font-semibold">成交 / 委托量</th>
                  <th className="py-2 px-3 text-right font-semibold">手续费</th>
                  <th className="py-2 px-3 text-center font-semibold">状态</th>
                  <th className="py-2 pl-3 pr-4 text-right font-semibold">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] font-mono-num">
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-10 text-center font-sans text-[var(--text-muted)]">
                      暂无符合条件的委托记录
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((ord) => {
                    const badge = STATUS_BADGE[ord.status];
                    return (
                      <tr key={ord.id} className="hover:bg-[var(--bg-subtle)] transition-colors">
                        <td className="py-2.5 pl-4 pr-3 text-[var(--text-muted)]">{formatDateTimeShort(ord.createdAt)}</td>
                        <td
                          onClick={() => selectSymbol(ord.symbol, true)}
                          className="py-2.5 px-3 font-sans cursor-pointer hover:underline"
                        >
                          <span className="font-semibold text-[var(--text-primary)]">{ord.name}</span>
                          <span className="ml-1.5 text-[10px] font-mono-num text-[var(--text-muted)]">{ord.symbol}</span>
                        </td>
                        <td className="py-2.5 px-3 text-center font-sans whitespace-nowrap">
                          <span
                            className={`inline-block whitespace-nowrap px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              ord.side === 'BUY' ? 'text-up bg-up-soft' : 'text-down bg-down-soft'
                            }`}
                          >
                            {ord.side === 'BUY' ? '买入' : '卖出'} · {ord.orderType === 'LIMIT' ? '限价' : '市价'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right text-[var(--text-primary)]">
                          {formatPrice(ord.price, ord.market)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                          {ord.filledPrice !== null ? formatPrice(ord.filledPrice, ord.market) : '--'}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[var(--text-primary)]">
                          {ord.filledQuantity.toLocaleString()} / {ord.quantity.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                          {formatMoney(ord.fee, ord.currency)}
                        </td>
                        <td className="py-2.5 px-3 text-center font-sans whitespace-nowrap">
                          <span className={`inline-block whitespace-nowrap px-2 py-0.5 rounded-full text-[10px] font-bold ${badge.className}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-2.5 pl-3 pr-4 text-right font-sans">
                          {ord.status === 'PENDING' ? (
                            <button
                              onClick={() => cancelOrder(ord.id)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-500/35 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 text-[11px] font-semibold cursor-pointer"
                            >
                              <XCircle className="w-3 h-3" /> 撤单
                            </button>
                          ) : (
                            <span className="text-[var(--text-muted)]">--</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}

          {subTab === 'trades' && (
            <table className="w-full text-xs">
              <thead className="text-[10.5px] text-[var(--text-muted)] bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] whitespace-nowrap">
                <tr>
                  <th className="py-2 pl-4 pr-3 text-left font-semibold">成交时间</th>
                  <th className="py-2 px-3 text-left font-semibold">标的</th>
                  <th className="py-2 px-3 text-center font-semibold">方向</th>
                  <th className="py-2 px-3 text-right font-semibold">成交价</th>
                  <th className="py-2 px-3 text-right font-semibold">成交数量</th>
                  <th className="py-2 px-3 text-right font-semibold">成交金额</th>
                  <th className="py-2 pl-3 pr-4 text-right font-semibold">手续费 / 税费</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] font-mono-num">
                {filteredTrades.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center font-sans text-[var(--text-muted)]">
                      暂无成交记录
                    </td>
                  </tr>
                ) : (
                  filteredTrades.map((t) => (
                    <tr key={t.id} className="hover:bg-[var(--bg-subtle)] transition-colors">
                      <td className="py-2.5 pl-4 pr-3 text-[var(--text-muted)]">{formatDateTimeShort(t.executedAt)}</td>
                      <td className="py-2.5 px-3 font-sans">
                        <span className="font-semibold text-[var(--text-primary)]">{t.name}</span>
                        <span className="ml-1.5 text-[10px] font-mono-num text-[var(--text-muted)]">{t.symbol}</span>
                      </td>
                      <td className="py-2.5 px-3 text-center font-sans">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            t.side === 'BUY' ? 'text-up bg-up-soft' : 'text-down bg-down-soft'
                          }`}
                        >
                          {t.side === 'BUY' ? '买入' : '卖出'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right text-[var(--text-primary)]">
                        {formatPrice(t.price, t.market)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-[var(--text-secondary)]">
                        {t.quantity.toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-[var(--text-primary)]">
                        {formatMoney(t.amount, t.currency)}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right text-[var(--text-secondary)]">
                        {formatMoney(t.fee, t.currency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}

          {subTab === 'cashflows' && (
            <table className="w-full text-xs">
              <thead className="text-[10.5px] text-[var(--text-muted)] bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] whitespace-nowrap">
                <tr>
                  <th className="py-2 pl-4 pr-3 text-left font-semibold">时间</th>
                  <th className="py-2 px-3 text-left font-semibold">币种</th>
                  <th className="py-2 px-3 text-left font-semibold">变动说明</th>
                  <th className="py-2 px-3 text-right font-semibold">变动金额</th>
                  <th className="py-2 pl-3 pr-4 text-right font-semibold">变动后可用余额</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)] font-mono-num">
                {filteredFlows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center font-sans text-[var(--text-muted)]">
                      暂无资金流水
                    </td>
                  </tr>
                ) : (
                  filteredFlows.map((cf) => (
                    <tr key={cf.id} className="hover:bg-[var(--bg-subtle)] transition-colors">
                      <td className="py-2.5 pl-4 pr-3 text-[var(--text-muted)]">{formatDateTimeShort(cf.createdAt)}</td>
                      <td className="py-2.5 px-3 text-[var(--text-secondary)]">{cf.currency}</td>
                      <td className="py-2.5 px-3 font-sans text-[var(--text-primary)]">{cf.description}</td>
                      <td className={`py-2.5 px-3 text-right font-semibold ${cf.amount >= 0 ? 'text-up' : 'text-down'}`}>
                        {formatMoney(cf.amount, cf.currency, true)}
                      </td>
                      <td className="py-2.5 pl-3 pr-4 text-right text-[var(--text-secondary)]">
                        {formatMoney(cf.balanceAfter, cf.currency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
