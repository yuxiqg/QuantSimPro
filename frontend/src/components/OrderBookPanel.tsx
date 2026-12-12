import { Clock3 } from 'lucide-react';
import { useState } from 'react';
import { useTerminalStore } from '../store/terminalView';
import type { StockQuote } from '../types/domain';
import { formatCompactVolume, formatMoney, formatPrice, formatSignedPercent } from '../utils/finance';

export function OrderBookPanel({ quote }: { quote: StockQuote }) {
  const {
    orderBook: snapshot,
    setSelectedLimitPrice,
    historyMode,
    klineBars,
    klineInterval,
    portfolio,
  } = useTerminalStore();
  const orderBook = snapshot?.symbol === quote.symbol ? snapshot : null;
  const [tab, setTab] = useState<'book' | 'trades'>('book');

  const asksDesc = orderBook ? [...orderBook.asks].sort((a, b) => b.price - a.price) : [];
  const bidsDesc = orderBook ? [...orderBook.bids].sort((a, b) => b.price - a.price) : [];
  const maxVol = Math.max(1, ...asksDesc.map((a) => a.volume), ...bidsDesc.map((b) => b.volume));

  const isUp = quote.change >= 0;

  if (historyMode) {
    const acc = portfolio?.accounts[quote.market];
    return (
      <div className="border-b border-[var(--border-subtle)] flex flex-col">
        <div className="h-9 px-3 border-b border-[var(--border-subtle)] bg-[var(--amber-soft)] flex items-center justify-between">
          <span className="text-[11.5px] font-bold text-[var(--amber)] inline-flex items-center gap-1.5">
            <Clock3 className="w-3.5 h-3.5" />
            历史成交概览
          </span>
          <span className="text-[10px] text-[var(--text-muted)]">点击收盘价填限价</span>
        </div>

        <div className="p-2.5 space-y-2.5 text-[11px]">
          {acc && portfolio && (
            <div className="grid grid-cols-2 gap-1.5">
              <div className="rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-2.5 py-1.5">
                <div className="text-[10px] text-[var(--text-muted)]">当前市场可用</div>
                <div className="font-mono-num text-xs font-bold text-[var(--text-primary)] mt-0.5">
                  {formatMoney(acc.available, acc.currency)}
                </div>
              </div>
              <div className="rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-2.5 py-1.5">
                <div className="text-[10px] text-[var(--text-muted)]">历史累计收益</div>
                <div
                  className={`font-mono-num text-xs font-bold mt-0.5 ${
                    portfolio.totalPnlCny >= 0 ? 'text-up' : 'text-down'
                  }`}
                >
                  {formatSignedPercent(portfolio.totalPnlPercent)}
                </div>
              </div>
            </div>
          )}

          <div>
            <div className="grid grid-cols-3 text-[10px] text-[var(--text-muted)] px-1 pb-1">
              <span>历史时刻</span>
              <span className="text-right">收盘价</span>
              <span className="text-right">成交量</span>
            </div>
            <div className="space-y-0.5 font-mono-num">
              {klineBars
                .slice(-6)
                .reverse()
                .map((b) => (
                  <button
                    key={b.time}
                    onClick={() => setSelectedLimitPrice(b.close)}
                    className="w-full grid grid-cols-3 py-1 px-1 rounded text-right hover:bg-[var(--bg-subtle)] cursor-pointer transition-colors"
                  >
                    <span className="text-left text-[var(--text-muted)]">
                      {new Date(b.time * 1000)
                        .toISOString()
                        .slice(
                          ['1d', '1w'].includes(klineInterval) ? 5 : 11,
                          ['1d', '1w'].includes(klineInterval) ? 10 : 16
                        )}
                    </span>
                    <span className={`font-semibold ${b.close >= b.open ? 'text-up' : 'text-down'}`}>
                      {formatPrice(b.close, quote.market)}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      {formatCompactVolume(b.volume, quote.market)}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="border-b border-[var(--border-subtle)] flex flex-col">
      {/* Header Tabs */}
      <div className="flex items-center justify-between px-2.5 h-9 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => setTab('book')}
            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
              tab === 'book'
                ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            五档盘口
          </button>
          <button
            onClick={() => setTab('trades')}
            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
              tab === 'trades'
                ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
            }`}
          >
            逐笔成交
          </button>
        </div>
        <span className="text-[10px] text-[var(--text-muted)]">点击价位填限价</span>
      </div>

      {tab === 'book' ? (
        <div className="px-2 py-1.5 text-[11px] font-mono-num">
          <div className="grid grid-cols-3 text-[10px] text-[var(--text-muted)] pb-1 px-1.5">
            <span>档位</span>
            <span className="text-right">价格</span>
            <span className="text-right">挂单量</span>
          </div>

          {/* Asks (卖五 -> 卖一) */}
          <div className="space-y-0.5">
            {asksDesc.map((lvl, idx) => {
              const labelIdx = asksDesc.length - idx;
              const volKnown = lvl.volumeAvailable !== false;
              const widthPct = volKnown ? Math.min(100, (lvl.volume / maxVol) * 100) : 0;
              return (
                <button
                  key={`ask_${lvl.price}`}
                  onClick={() => setSelectedLimitPrice(lvl.price)}
                  className="relative w-full grid grid-cols-3 items-center py-0.5 px-1.5 rounded hover:bg-[var(--bg-subtle)] cursor-pointer overflow-hidden"
                >
                  <div
                    className="absolute right-0 top-0.5 bottom-0.5 rounded-xs bg-down-soft pointer-events-none"
                    style={{ width: `${widthPct}%` }}
                  />
                  <span className="relative text-left text-[var(--text-muted)]">卖{labelIdx}</span>
                  <span className="relative text-right font-semibold text-down">
                    {formatPrice(lvl.price, quote.market)}
                  </span>
                  <span className="relative text-right text-[var(--text-secondary)]">
                    {volKnown ? formatCompactVolume(lvl.volume, quote.market) : '--'}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Mid Price Divider */}
          <div className="my-1.5 py-1 px-2 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-between">
            <span className="text-[10.5px] text-[var(--text-muted)] font-sans">最新成交</span>
            <button
              onClick={() => setSelectedLimitPrice(quote.price)}
              className={`text-sm font-bold cursor-pointer hover:underline ${isUp ? 'text-up' : 'text-down'}`}
            >
              {formatPrice(quote.price, quote.market)}
            </button>
          </div>

          {/* Bids (买一 -> 买五) */}
          <div className="space-y-0.5">
            {bidsDesc.map((lvl, idx) => {
              const volKnown = lvl.volumeAvailable !== false;
              const widthPct = volKnown ? Math.min(100, (lvl.volume / maxVol) * 100) : 0;
              return (
                <button
                  key={`bid_${lvl.price}`}
                  onClick={() => setSelectedLimitPrice(lvl.price)}
                  className="relative w-full grid grid-cols-3 items-center py-0.5 px-1.5 rounded hover:bg-[var(--bg-subtle)] cursor-pointer overflow-hidden"
                >
                  <div
                    className="absolute right-0 top-0.5 bottom-0.5 rounded-xs bg-up-soft pointer-events-none"
                    style={{ width: `${widthPct}%` }}
                  />
                  <span className="relative text-left text-[var(--text-muted)]">买{idx + 1}</span>
                  <span className="relative text-right font-semibold text-up">
                    {formatPrice(lvl.price, quote.market)}
                  </span>
                  <span className="relative text-right text-[var(--text-secondary)]">
                    {volKnown ? formatCompactVolume(lvl.volume, quote.market) : '--'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="p-2 text-[11px] font-mono-num max-h-64 overflow-y-auto">
          <div className="grid grid-cols-3 text-[10px] text-[var(--text-muted)] pb-1 px-1.5">
            <span>时间</span>
            <span className="text-right">成交价</span>
            <span className="text-right">成交量</span>
          </div>
          <div className="space-y-0.5">
            {(orderBook?.recentTrades || []).map((tr) => (
              <div
                key={tr.id}
                onClick={() => setSelectedLimitPrice(tr.price)}
                className="grid grid-cols-3 py-1 px-1.5 rounded hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <span className="text-[var(--text-muted)]">{tr.time}</span>
                <span className={`text-right font-semibold ${tr.side === 'BUY' ? 'text-up' : 'text-down'}`}>
                  {formatPrice(tr.price, quote.market)}
                </span>
                <span className="text-right text-[var(--text-secondary)]">
                  {formatCompactVolume(tr.volume, quote.market)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
