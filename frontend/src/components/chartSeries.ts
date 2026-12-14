import type { ISeriesApi, LineData, UTCTimestamp } from 'lightweight-charts';
import type { KlineBar } from '../types/domain';

type Series<T extends 'Candlestick' | 'Area' | 'Histogram' | 'Line'> =
  Pick<ISeriesApi<T>, 'setData' | 'update'>;

type ChartSeries = {
  candle: Series<'Candlestick'> | null;
  area: Series<'Area'> | null;
  volume: Series<'Histogram'>;
  averages: Series<'Line'>[];
};

export type ChartFrame = { symbol: string; bars: KlineBar[]; ma: boolean };

function same(a: KlineBar, b: KlineBar) {
  return a === b || (a.time === b.time && a.open === b.open && a.close === b.close &&
    a.low === b.low && a.high === b.high && a.volume === b.volume);
}

function change(previous: ChartFrame | null, next: ChartFrame) {
  if (!previous || previous.symbol !== next.symbol || previous.ma !== next.ma) return 'replace';
  const old = previous.bars;
  const bars = next.bars;
  if (old === bars) return 'skip';
  const n = old.length;
  if (!n || bars.length < n || bars.length > n + 1) return 'replace';
  // A rolling 1,500-bar window, corrections and out-of-order history require
  // replacement. update() cannot evict the oldest point from the chart.
  for (let i = 0; i < n - 1; i++) {
    if (!same(old[i], bars[i])) return 'replace';
  }
  if (old[n - 1].time !== bars[n - 1].time) return 'replace';
  const unchanged = same(old[n - 1], bars[n - 1]);
  if (bars.length === n) return unchanged ? 'skip' : 'update';
  return unchanged && bars[n].time > bars[n - 1].time ? 'update' : 'replace';
}

function roundAverage(value: number) {
  const cents = value * 100;
  // Below 2^52 every half-integer is exactly representable. Multiplication
  // can round onto this boundary, so resolve ties using the original value.
  const rounded = Math.round(cents);
  if (cents > 0 && cents < 2 ** 52 && rounded - cents !== 0.5) return rounded / 100;
  return Number(value.toFixed(2));
}

function movingAverage(bars: KlineBar[], period: number, lastOnly: boolean): LineData[] {
  // Preserve the original floating-point addition order, including half-cent ties.
  if (bars.length < period) return [];
  const first = lastOnly ? bars.length - 1 : period - 1;
  const result = new Array<LineData>(bars.length - first);
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= first) {
      result[i - first] = { time: bars[i].time as UTCTimestamp, value: roundAverage(sum / period) };
    }
  }
  return result;
}

export function drawBars(series: ChartSeries, previous: ChartFrame | null, next: ChartFrame,
  upColor: string, downColor: string) {
  const mode = change(previous, next);
  if (mode === 'skip') return;
  const { bars, ma } = next;
  const candle = (b: KlineBar) => ({
    time: b.time as UTCTimestamp, open: b.open, high: b.high, low: b.low, close: b.close,
  });
  const area = (b: KlineBar) => ({ time: b.time as UTCTimestamp, value: b.close });
  const volume = (b: KlineBar) => ({
    time: b.time as UTCTimestamp, value: b.volume, color: b.close >= b.open ? upColor : downColor,
  });
  if (mode === 'update') {
    const bar = bars[bars.length - 1];
    series.candle?.update(candle(bar));
    series.area?.update(area(bar));
    series.volume.update(volume(bar));
  } else {
    series.candle?.setData(bars.map(candle));
    series.area?.setData(bars.map(area));
    series.volume.setData(bars.map(volume));
  }
  const periods = [5, 10, 20];
  series.averages.forEach((line, i) => {
    const points = ma ? movingAverage(bars, periods[i], mode === 'update') : [];
    if (mode === 'replace') line.setData(points);
    else if (points.length) line.update(points[0]);
  });
}
