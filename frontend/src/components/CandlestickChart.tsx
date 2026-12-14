import {
  ColorType,
  CrosshairMode,
  type IChartApi,
  type ISeriesApi,
  createChart,
} from 'lightweight-charts';
import { useEffect, useRef, useState } from 'react';
import { drawBars, type ChartFrame } from './chartSeries';
import { useTerminalStore } from '../store/terminalView';
import type { KlineBar, KlineInterval, StockQuote } from '../types/domain';
import { formatCompactVolume, formatPrice } from '../utils/finance';

const INTERVALS: Array<{ id: KlineInterval; label: string }> = [
  { id: '1m', label: '1分' },
  { id: '5m', label: '5分' },
  { id: '15m', label: '15分' },
  { id: '1h', label: '1时' },
  { id: '1d', label: '日K' },
  { id: '1w', label: '周K' },
];

export function CandlestickChart({ quote }: { quote: Pick<StockQuote, 'symbol' | 'market'> }) {
  const { klineInterval, setKlineInterval, klineBars, klineLoading, theme, colorScheme, historyMode } =
    useTerminalStore();

  const [chartStyle, setChartStyle] = useState<'candle' | 'area'>('candle');
  const [showMA, setShowMA] = useState(true);
  const [hoveredBar, setHoveredBar] = useState<KlineBar | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const areaSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ma5Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ma10Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const ma20Ref = useRef<ISeriesApi<'Line'> | null>(null);
  const frameRef = useRef<ChartFrame | null>(null);
  const viewportKeyRef = useRef<string>('');

  const upColor = colorScheme === 'cn' ? '#f04458' : '#00c48c';
  const downColor = colorScheme === 'cn' ? '#00c48c' : '#f04458';
  const upVolColor = colorScheme === 'cn' ? 'rgba(240, 68, 88, 0.34)' : 'rgba(0, 196, 140, 0.34)';
  const downVolColor = colorScheme === 'cn' ? 'rgba(0, 196, 140, 0.34)' : 'rgba(240, 68, 88, 0.34)';

  // Build / rebuild chart on theme, colorScheme, or chartStyle change
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isDark = theme === 'dark';
    const chart = createChart(el, {
      width: el.clientWidth,
      height: el.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: isDark ? '#0e131c' : '#ffffff' },
        textColor: isDark ? '#8b9cb5' : '#475569',
        fontFamily: "'JetBrains Mono', Inter, sans-serif",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: isDark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(15, 23, 42, 0.06)' },
        horzLines: { color: isDark ? 'rgba(255, 255, 255, 0.045)' : 'rgba(15, 23, 42, 0.06)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: isDark ? '#475569' : '#94a3b8',
          labelBackgroundColor: isDark ? '#192232' : '#334155',
        },
        horzLine: {
          color: isDark ? '#475569' : '#94a3b8',
          labelBackgroundColor: isDark ? '#192232' : '#334155',
        },
      },
      rightPriceScale: {
        borderColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.085)',
        scaleMargins: { top: 0.08, bottom: 0.24 },
      },
      timeScale: {
        borderColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(15, 23, 42, 0.085)',
        timeVisible: !historyMode || !['1d', '1w'].includes(klineInterval),
        secondsVisible: false,
      },
    });

    chartRef.current = chart;
    candleSeriesRef.current = null;
    areaSeriesRef.current = null;

    if (chartStyle === 'candle') {
      candleSeriesRef.current = chart.addCandlestickSeries({
        upColor,
        downColor,
        borderUpColor: upColor,
        borderDownColor: downColor,
        wickUpColor: upColor,
        wickDownColor: downColor,
      });
    } else {
      areaSeriesRef.current = chart.addAreaSeries({
        lineColor: '#3b82f6',
        topColor: 'rgba(59, 130, 246, 0.28)',
        bottomColor: 'rgba(59, 130, 246, 0.01)',
        lineWidth: 2,
      });
    }

    volSeriesRef.current = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
    });
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
    });

    ma5Ref.current = chart.addLineSeries({
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    ma10Ref.current = chart.addLineSeries({
      color: '#38bdf8',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    ma20Ref.current = chart.addLineSeries({
      color: '#a855f7',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    ro.observe(el);

    const onCrosshair = ({ time, logical }: { time?: unknown; logical?: number }) => {
      // Price and volume cover every timestamp. The MA lines add no extra times.
      const bars = frameRef.current?.bars;
      const bar = logical === undefined ? undefined : bars?.[logical];
      if (bar && bar.time === time) setHoveredBar(bar);
      else setHoveredBar(typeof time === 'number' && bars ? bars.find((b) => b.time === time) ?? null : null);
    };
    chart.subscribeCrosshairMove(onCrosshair);

    return () => {
      frameRef.current = null;
      chart.unsubscribeCrosshairMove(onCrosshair);
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [theme, colorScheme, chartStyle, upColor, downColor, historyMode, klineInterval]);

  useEffect(() => {
    const volume = volSeriesRef.current;
    const [ma5, ma10, ma20] = [ma5Ref.current, ma10Ref.current, ma20Ref.current];
    if (!chartRef.current || !volume || !ma5 || !ma10 || !ma20) return;
    const next = { symbol: quote.symbol, bars: klineBars, ma: showMA && chartStyle === 'candle' };
    const previous = frameRef.current;
    frameRef.current = next;
    drawBars({
      candle: candleSeriesRef.current, area: areaSeriesRef.current, volume, averages: [ma5, ma10, ma20],
    }, previous, next, upVolColor, downVolColor);
  }, [quote.symbol, klineBars, showMA, chartStyle, upVolColor, downVolColor, theme, historyMode, klineInterval]);

  // Set readable default window (~130 recent bars) once bars load for a new symbol/interval/style,
  // while keeping all earlier historical bars scrollable and zoomable to the left.
  useEffect(() => {
    setHoveredBar(null);
    viewportKeyRef.current = '';
  }, [quote.symbol, klineInterval, chartStyle, theme, colorScheme, historyMode]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || klineBars.length === 0) return;
    const key = `${quote.symbol}|${klineInterval}|${chartStyle}|${historyMode ? 'h' : 'l'}`;
    if (viewportKeyRef.current === key) return;
    viewportKeyRef.current = key;
    const defaultWindow = 130;
    if (klineBars.length > defaultWindow) {
      chart.timeScale().setVisibleLogicalRange({
        from: klineBars.length - defaultWindow,
        to: klineBars.length + 3,
      });
    } else {
      chart.timeScale().fitContent();
    }
  }, [quote.symbol, klineInterval, chartStyle, historyMode, klineBars.length, theme, colorScheme]);

  const activeBar = hoveredBar || (klineBars.length > 0 ? klineBars[klineBars.length - 1] : null);
  const isHistory = Boolean(historyMode);

  return (
    <div className="flex flex-col overflow-hidden flex-1 min-h-[380px]">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 h-9 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-0.5">
          <button
            onClick={() => setChartStyle('area')}
            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
              chartStyle === 'area'
                ? isHistory
                  ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
                  : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            分时
          </button>
          <button
            onClick={() => setChartStyle('candle')}
            className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
              chartStyle === 'candle'
                ? isHistory
                  ? 'bg-[var(--amber-soft)] text-[var(--amber)]'
                  : 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            K线
          </button>

          <div className="h-3.5 w-px bg-[var(--border-subtle)] mx-1.5" />

          {INTERVALS.map((iv) => (
            <button
              key={iv.id}
              onClick={() => setKlineInterval(iv.id)}
              className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer transition-colors ${
                klineInterval === iv.id
                  ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {iv.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 text-[11px]">
          {chartStyle === 'candle' && (
            <button
              onClick={() => setShowMA((v) => !v)}
              className={`flex items-center gap-2 px-2 py-0.5 rounded border text-[10.5px] font-mono-num font-medium cursor-pointer transition-colors ${
                showMA
                  ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              <span className="text-amber-400">MA5</span>
              <span className="text-sky-400">MA10</span>
              <span className="text-purple-400">MA20</span>
            </button>
          )}
        </div>
      </div>

      {/* Live OHLCV Legend Strip */}
      {activeBar && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3.5 py-1.5 bg-[var(--bg-elevated)] border-b border-[var(--border-subtle)] text-[11px] font-mono-num">
          <span className="text-[var(--text-muted)]">
            开 <strong className="text-[var(--text-primary)] font-semibold">{formatPrice(activeBar.open, quote.market)}</strong>
          </span>
          <span className="text-[var(--text-muted)]">
            高 <strong className="text-up font-semibold">{formatPrice(activeBar.high, quote.market)}</strong>
          </span>
          <span className="text-[var(--text-muted)]">
            低 <strong className="text-down font-semibold">{formatPrice(activeBar.low, quote.market)}</strong>
          </span>
          <span className="text-[var(--text-muted)]">
            收{' '}
            <strong className={`font-semibold ${activeBar.close >= activeBar.open ? 'text-up' : 'text-down'}`}>
              {formatPrice(activeBar.close, quote.market)}
            </strong>
          </span>
          <span className="text-[var(--text-muted)]">
            量 <strong className="text-[var(--text-secondary)] font-medium">{formatCompactVolume(activeBar.volume, quote.market)}</strong>
          </span>
        </div>
      )}

      {/* Chart Canvas */}
      <div className="relative flex-1 min-h-[320px] w-full">
        <div ref={containerRef} className="absolute inset-0" />
        {historyMode && !klineLoading && !klineBars.length && (
          <div className="absolute inset-0 grid place-items-center text-xs text-[var(--text-muted)]">
            该时段暂无此周期数据，请切换日 K 或周 K
          </div>
        )}
        {klineLoading && (
          <div className="absolute inset-0 bg-[var(--bg-surface)]/65 flex items-center justify-center text-xs text-[var(--text-muted)]">
            加载 K 线行情中...
          </div>
        )}
      </div>
    </div>
  );
}
