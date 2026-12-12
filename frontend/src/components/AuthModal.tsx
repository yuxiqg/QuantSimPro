import { AlertTriangle, X } from 'lucide-react';
import { useState } from 'react';
import { useTerminalStore } from '../store/useTerminalStore';
import { CapitalFields, defaults } from './Funding';

export function AuthModal() {
  const { authModalOpen, setAuthModalOpen, login, register, dataMode } = useTerminalStore();
  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [account, setAccount] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [capital, setCapital] = useState(defaults);

  if (!authModalOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (tab === 'login') {
        await login(account, password);
      } else {
        await register(username, email, password, capital);
      }
      setAccount('');
      setUsername('');
      setEmail('');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={() => setAuthModalOpen(false)} />
      <div
        className="relative z-10 w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              {tab === 'login' ? '登录 QuantSim Pro' : '创建交易账户'}
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              三大市场独立记账，起始本金可自定义，支持随时充值。
            </p>
          </div>
          <button
            onClick={() => setAuthModalOpen(false)}
            className="p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[var(--bg-input)] border border-[var(--border-subtle)] mb-4">
          <button
            onClick={() => {
              setTab('login');
              setError(null);
            }}
            className={`py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
              tab === 'login' ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'
            }`}
          >
            账号登录
          </button>
          <button
            onClick={() => {
              setTab('register');
              setError(null);
            }}
            className={`py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors ${
              tab === 'register'
                ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)]'
            }`}
          >
            新用户注册
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {tab === 'login' ? (
            <div>
              <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">用户名或邮箱</label>
              <input
                value={account}
                onChange={(e) => setAccount(e.target.value)}
                required
                placeholder="trader@quantsim.local"
                className="w-full h-9 px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
          ) : (
            <>
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">交易员昵称</label>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                  placeholder="例如 AlphaTrader"
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">邮箱地址</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-[11px] font-medium text-[var(--text-secondary)] mb-1">登录密码</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
              placeholder="至少 6 位字符"
              className="w-full h-9 px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
            />
          </div>

          {tab === 'register' && <CapitalFields value={capital} change={setCapital} />}
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-400">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full h-9 rounded-lg bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60 text-white text-xs font-bold cursor-pointer transition-colors"
          >
            {loading ? '处理中...' : tab === 'login' ? '立即登录' : '创建交易账号'}
          </button>
        </form>

        {dataMode === 'mock' && (
          <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] leading-relaxed">
            提示：当前为前端独立演示模式，任意输入即可体验登录/注册流程；接入 FastAPI 后端后将自动走 JWT 鉴权与数据库持久化。
          </div>
        )}
      </div>
    </div>
  );
}

export function ConfirmResetModal({
  open,
  onClose,
  onConfirm,
  historical = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  historical?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={onClose} />
      <div
        className="relative z-10 w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-5"
        style={{ boxShadow: 'var(--shadow-popover)' }}
      >
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-[var(--amber-soft)] text-[var(--amber)] shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              {historical ? '确认重置历史账户资金？' : '确认重置实时盘资金？'}
            </h3>
            <p className="text-xs text-[var(--text-secondary)] mt-1.5 leading-relaxed">
              {historical
                ? '当前历史存档的人民币、美元、港币本金和余额将全部归零，持仓、委托和流水将清空。实时盘和其他存档不受影响。'
                : '实时盘的人民币、美元、港币本金和余额将全部归零，持仓、委托和流水将清空。历史存档保留。'}
              此操作不可撤销，之后可随时充值。
            </p>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-xs text-rose-400 mt-3">
            {error}
          </p>
        )}
        <div className="flex items-center justify-end gap-2 mt-5">
          <button
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            取消
          </button>
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onClose();
              } catch (err) {
                setError(err instanceof Error ? err.message : '重置失败');
              } finally {
                setBusy(false);
              }
            }}
            className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {busy ? '重置中...' : '确认重置'}
          </button>
        </div>
      </div>
    </div>
  );
}
