import type { KlineBar, KlineInterval, QuoteTickEvent, StockQuote } from '../types/domain';

const minutes = { '1m': 1, '5m': 5, '15m': 15, '1h': 60 };
const ny = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});

function tradingDay(time: number, market: StockQuote['market']) {
  if (market !== 'US') return Math.floor((time + 28800) / 86400);
  const parts = Object.fromEntries(ny.formatToParts(time * 1000).map(p => [p.type, p.value]));
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day) / 86400000;
}

// Intraday volume is cumulative on the wire. Only add changes since the previous tick.
export function updateBars(
  bars: KlineBar[], interval: KlineInterval, previous: StockQuote, tick: QuoteTickEvent['data']
): KlineBar[] {
  const last = bars.at(-1);
  const time = Date.parse(tick.updatedAt) / 1000;
  if (!last || !Number.isFinite(time)) return bars;
  const day = tradingDay(time, previous.market);
  const prevTime = Date.parse(previous.updatedAt) / 1000;
  const sameDay = Number.isFinite(prevTime) && tradingDay(prevTime, previous.market) === day;
  const delta = sameDay ? Math.max(0, tick.volume - previous.volume) : time > prevTime ? tick.volume : 0;
  let start: number;
  if (interval === '1d' || interval === '1w') {
    const period = (d: number) => interval === '1w' ? Math.floor((d + 3) / 7) : d;
    // Daily data may use UTC midnight or the exchange open timestamp.
    const lastDay = last.time % 86400 === 0 ? last.time / 86400 : tradingDay(last.time, previous.market);
    if (period(day) < period(lastDay)) return bars;
    start = period(day) === period(lastDay) ? last.time : day * 86400;
  } else {
    const step = minutes[interval] * 60;
    if (time < last.time) return bars;
    const halfHour = interval === '1h' && (previous.market === 'US' || (time + 28800) % 86400 < 43200);
    const anchor = halfHour ? 1800 : 0;
    start = anchor + Math.floor((time - anchor) / step) * step;
    if (start < last.time && time < last.time + step) start = last.time;
  }
  const price = tick.price;
  if (start > last.time) {
    const daily = interval === '1d';
    return [...bars.slice(-119), {
      time: start, open: price, close: price, high: price, low: price,
      volume: daily ? tick.volume : delta,
    }];
  }
  return [...bars.slice(0, -1), {
    ...last, close: price, high: Math.max(last.high, price), low: Math.min(last.low, price),
    volume: interval === '1d' ? tick.volume : last.volume + delta,
  }];
}
