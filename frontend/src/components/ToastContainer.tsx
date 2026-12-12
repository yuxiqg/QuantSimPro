import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useTerminalStore } from '../store/useTerminalStore';

export function ToastContainer() {
  const { toasts, dismissToast } = useTerminalStore();

  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
      {toasts.map((t) => {
        const Icon = t.kind === 'success' ? CheckCircle2 : t.kind === 'error' ? AlertCircle : Info;
        const iconColor =
          t.kind === 'success' ? 'text-emerald-400' : t.kind === 'error' ? 'text-rose-400' : 'text-blue-400';

        return (
          <div
            key={t.id}
            className="pointer-events-auto flex items-start gap-2.5 p-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]"
            style={{ boxShadow: 'var(--shadow-popover)' }}
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold text-[var(--text-primary)]">{t.title}</div>
              {t.detail && <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">{t.detail}</div>}
            </div>
            <button
              onClick={() => dismissToast(t.id)}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
