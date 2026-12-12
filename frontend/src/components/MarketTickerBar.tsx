import { Wifi, WifiOff } from 'lucide-react';
import { useTerminalStore } from '../store/useTerminalStore';
import { formatPrice, formatSignedNumber, formatSignedPercent, STATUS_META } from '../utils/finance';

export function MarketTickerBar() {
  const indices = useTerminalStore((s) => s.indices);
  const connectionStatus = useTerminalStore((s) => s.connectionStatus);
  const dataMode = useTerminalStore((s) => s.dataMode);

  if (indices.length === 0) return null;

  return (
    <div className="h-8 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 flex items-center justify-between gap-4 overflow-x-auto no-scrollbar select-none">
      <div className="flex items-center gap-4 min-w-0">
        {indices.map((idx) => {
          const isUp = idx.change >= 0;
          const statusMeta = STATUS_META[idx.status];
          return (
            <div key={idx.symbol} className="flex items-center gap-1.5 shrink-0 text-[11px] whitespace-nowrap">
              <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} title={statusMeta.label} />
              <span className="font-medium text-[var(--text-secondary)]">{idx.name}</span>
              <span className={`font-mono-num font-bold ${isUp ? 'text-up' : 'text-down'}`}>
                {formatPrice(idx.price)}
              </span>
              <span className={`font-mono-num ${isUp ? 'text-up' : 'text-down'}`}>
                <span className="hidden 2xl:inline">{formatSignedNumber(idx.change)} </span>
                {formatSignedPercent(idx.changePercent)}
              </span>
            </div>
          );
        })}
      </div>

      <div className="hidden md:flex items-center gap-1.5 shrink-0 text-[10.5px] text-[var(--text-muted)] whitespace-nowrap pl-3 border-l border-[var(--border-subtle)]">
        {connectionStatus === 'connected' ? (
          <Wifi className="w-3 h-3 text-emerald-400" />
        ) : (
          <WifiOff className="w-3 h-3 text-amber-400" />
        )}
        <span>
          {dataMode === 'api'
            ? connectionStatus === 'connected'
              ? '实时行情 · 已连接'
              : '行情重连中'
            : '本地演示行情'}
        </span>
      </div>
    </div>
  );
}
