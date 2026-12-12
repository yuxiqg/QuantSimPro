import { useState } from 'react';
import { Wallet, X } from 'lucide-react';
import type { Capital, MarketType } from '../types/domain';
import { useTerminalStore } from '../store/terminalView';
import { formatMoney } from '../utils/finance';

const markets = [
  ['CN', 'A 股', 'CNY', 'initialCashCny'],
  ['US', '美股', 'USD', 'initialCashUsd'],
  ['HK', '港股', 'HKD', 'initialCashHkd'],
] as const;

export const defaults: Capital = { initialCashCny: 500000, initialCashUsd: 50000, initialCashHkd: 150000 };

const field =
  'block w-full mt-1 rounded-lg px-2.5 py-2 border border-[var(--border-strong)] bg-[var(--bg-input)] text-[var(--text-primary)] font-mono-num text-xs outline-none focus:border-[var(--accent)]';

export function CapitalFields({ value, change }: { value: Capital; change: (c: Capital) => void }) {
  return (
    <fieldset className="my-2 text-xs">
      <legend className="mb-2 text-[11px] font-medium text-[var(--text-secondary)]">
        起始本金 · 可填 0，之后可随时充值
      </legend>
      <div className="grid grid-cols-3 gap-2">
        {markets.map(([, title, currency, key]) => (
          <label key={key} className="text-[11px] text-[var(--text-secondary)]">
            {title} · {currency}
            <input
              className={field}
              type="number"
              min="0"
              max="999999999999"
              step="0.01"
              required
              value={Number.isNaN(value[key]) ? '' : value[key]}
              onChange={(e) => change({ ...value, [key]: e.target.valueAsNumber })}
            />
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function DepositModal({ close }: { close: () => void }) {
  const { deposit, portfolio, quotes, activeSymbol, historyMode } = useTerminalStore();
  const [market, setMarket] = useState<MarketType>(quotes[activeSymbol]?.market ?? 'CN');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const currency = markets.find((m) => m[0] === market)![2];
  const cash = portfolio?.accounts[market]?.available;
  const isHistory = Boolean(historyMode);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 backdrop-blur-xs p-4">
      <div className="fixed inset-0" onClick={() => !busy && close()} />
      <form
        role="dialog"
        aria-label="账户充值"
        className="relative z-10 w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5 space-y-4 text-xs"
        style={{ boxShadow: 'var(--shadow-popover)' }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          try {
            await deposit(market, Number(amount));
            close();
          } catch (err) {
            setError(err instanceof Error ? err.message : '充值失败');
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="flex gap-2 items-center text-sm font-bold text-[var(--text-primary)]">
          <Wallet size={16} style={{ color: isHistory ? 'var(--amber)' : 'var(--accent)' }} />
          <span>{isHistory ? '历史炒股充值' : '实时盘充值'}</span>
          <button
            type="button"
            className="ml-auto p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            aria-label="关闭"
            disabled={busy}
            onClick={close}
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)]">
          {markets.map(([m, label, cur]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMarket(m)}
              className={`rounded-md py-1.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                market === m
                  ? isHistory
                    ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
                    : 'bg-[var(--bg-elevated)] text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {label} {cur}
            </button>
          ))}
        </div>

        <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
          充值金额 · {currency}
          <input
            className={field}
            type="number"
            min="0.01"
            max="999999999999"
            step="0.01"
            placeholder="输入自定义金额"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            autoFocus
          />
        </label>

        <div className="grid grid-cols-3 gap-1.5">
          {[10000, 50000, 100000].map((n) => (
            <button
              className={`text-[11px] font-mono-num font-semibold rounded-md border py-1.5 cursor-pointer transition-colors ${
                Number(amount) === n
                  ? isHistory
                    ? 'border-[var(--amber)] text-[var(--amber)] bg-[var(--amber-soft)]'
                    : 'border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              type="button"
              key={n}
              onClick={() => setAmount(String(n))}
            >
              {n.toLocaleString()}
            </button>
          ))}
        </div>

        {cash != null && (
          <div className="flex items-center justify-between text-[11px] px-2.5 py-2 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
            <span className="text-[var(--text-muted)]">充值后可用</span>
            <span className="font-mono-num font-bold text-[var(--text-primary)]">
              {formatMoney(cash + Number(amount || 0), currency)}
            </span>
          </div>
        )}

        <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
          仅增加账户虚拟资金，不产生真实扣款，不改变现有持仓或挂单。
        </p>

        {error && (
          <p role="alert" className="text-rose-400 text-xs">
            {error}
          </p>
        )}

        <button
          className="w-full h-9 rounded-lg font-bold text-xs cursor-pointer disabled:opacity-50 transition-all"
          style={{
            backgroundColor: isHistory ? 'var(--amber)' : 'var(--accent)',
            color: isHistory ? '#090d14' : '#ffffff',
          }}
          disabled={busy}
        >
          {busy ? '处理中…' : '确认充值'}
        </button>
      </form>
    </div>
  );
}
