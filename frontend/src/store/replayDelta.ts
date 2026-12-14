import type { Game } from './replayView';

// A full response has no cursor (including responses from older servers).
export type ReplayUpdate = Game & {
  deltaFrom?: { version: number; clock: string; events: number; cancelled: number };
};

export function mergeReplay(base: Game, update: ReplayUpdate): Game | null {
  if (update.id !== base.id) return null;
  if (!('deltaFrom' in update)) return update;
  const { deltaFrom: from, ...next } = update;
  // Expansion can change the symbol set without incrementing the action version.
  if (!from || from.version !== base.version || next.version !== base.version + 1 ||
      from.clock !== base.clock || typeof next.clock !== 'string' || next.clock < base.clock ||
      next.interval !== base.interval || !Array.isArray(next.events) || !Array.isArray(next.cancelled) ||
      !Array.isArray(next.stocks) || !Array.isArray(next.symbols) ||
      from.events !== base.events.length || from.cancelled !== base.cancelled.length ||
      next.stocks.length !== base.stocks.length || next.symbols.length !== base.symbols.length) return null;

  const stocks: Game['stocks'] = [];
  for (const [i, stock] of next.stocks.entries()) {
    const old = base.stocks[i];
    if (stock?.symbol !== old.symbol || next.symbols[i] !== base.symbols[i]) return null;
    const added = stock.bars;
    if (!Array.isArray(added) || added.length > 1 || (added.length && (base.clock === next.clock ||
        !Number.isFinite(added[0]?.time) ||
        added[0].time <= (old.bars.at(-1)?.time ?? -Infinity)))) return null;
    // The server keeps the last 1,500 visible bars per stock. Never mutate a
    // previous render's array, and share it when that exchange has no new bar.
    const bars = added.length ? old.bars.slice(-1499) : old.bars;
    if (added.length) bars.push(added[0]);
    stocks.push({ ...stock, bars });
  }
  const day = next.clock.slice(0, 10);
  if (!next.curve?.[day]) return null;
  const marketCurve = { ...base.marketCurve };
  for (const market of ['CN', 'US', 'HK'] as const) {
    const point = next.marketCurve?.[market]?.[day];
    if (!point) return null;
    marketCurve[market] = { ...marketCurve[market], [day]: point };
  }
  return {
    ...next, stocks, marketCurve,
    curve: { ...base.curve, [day]: next.curve[day] },
    events: next.events.length ? next.events.concat(base.events) : base.events,
    cancelled: next.cancelled.length ? base.cancelled.concat(next.cancelled) : base.cancelled,
  };
}
