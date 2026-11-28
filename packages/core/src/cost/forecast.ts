import { createHash } from 'node:crypto';

// The repository cost forecast (Phase 13, DECISIONS.md D110, D111). Arithmetic on past days, with no model calls: each
// day ahead is filled with a randomly chosen past day of the same kind (weekday or weekend), many times over, and the
// spread of those totals is the range. Amounts are millionths of a US dollar, like the cost records.

const DAY = 86_400_000;
/** Days of history the forecast reads, at most. */
export const HISTORY_DAYS = 56;
/** Days of tracking needed before a forecast is shown. */
export const MIN_HISTORY_DAYS = 28;
const RUNS = 2000;
const BACKTEST_DAYS = 28;
const BACKTEST_STEP = 7;
const MAX_WINDOWS = 26;

export interface DayTotal {
  /** A UTC date, YYYY-MM-DD. */
  date: string;
  micros: number;
}

export interface Range {
  low: number;
  mid: number;
  high: number;
}

export interface Accuracy {
  /** Past 4-week forecasts checked against what happened. */
  windows: number;
  /** How many of them had the real total inside the range. */
  hits: number;
  /** The middle of the forecasts' misses, in micros; null with nothing to check. */
  typicalMissMicros: number | null;
}

const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (date: string) => Date.parse(`${date}T00:00:00.000Z`);
const isWeekend = (date: string) => [0, 6].includes(new Date(ms(date)).getUTCDay());

/** The UTC dates in [from, to). */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = ms(from); t < ms(to); t += DAY) out.push(toDay(t));
  return out;
}

/** A small seeded generator (mulberry32), so a forecast reads the same each time it is opened. */
function random(seed: string): () => number {
  let a = createHash('sha256').update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]!;

/** The total for `ahead` days, as a range holding `coverage` of the simulated totals (80% unless asked). */
export function forecastRange(history: DayTotal[], ahead: string[], { seed, coverage = 0.8 }: { seed: string; coverage?: number }): Range {
  if (!ahead.length || !history.length) return { low: 0, mid: 0, high: 0 };
  const pool = { weekend: history.filter((d) => isWeekend(d.date)).map((d) => d.micros), weekday: history.filter((d) => !isWeekend(d.date)).map((d) => d.micros) };
  const all = history.map((d) => d.micros);
  const pools = ahead.map((date) => {
    const kind = pool[isWeekend(date) ? 'weekend' : 'weekday'];
    return kind.length ? kind : all;
  });
  const next = random(seed);
  const pick = (p: number[]) => p[Math.floor(next() * p.length)]!;
  const totals: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    // A few weeks of history only estimate the typical day, so each run first redraws a history of its own, as it might
    // have gone, and fills the days ahead from that. Without this step the range is too narrow (D111).
    const redrawn = new Map(pools.map((p) => [p, p.map(() => pick(p))]));
    let total = 0;
    for (const p of pools) total += pick(redrawn.get(p)!);
    totals.push(total);
  }
  totals.sort((a, b) => a - b);
  const tail = (1 - coverage) / 2;
  return { low: Math.round(quantile(totals, tail)), mid: Math.round(quantile(totals, 0.5)), high: Math.round(quantile(totals, 1 - tail)) };
}

/**
 * Checks the method against the past: from every week with 4 weeks of history before it and 4 weeks after, forecast the
 * next 4 weeks from what was known then, and see whether the real total landed in the range. Days must be consecutive.
 */
export function backtest(daily: DayTotal[], { seed, coverage = 0.8 }: { seed: string; coverage?: number }): Accuracy {
  const misses: number[] = [];
  let hits = 0;
  const starts: number[] = [];
  for (let s = MIN_HISTORY_DAYS; s + BACKTEST_DAYS <= daily.length; s += BACKTEST_STEP) starts.push(s);
  for (const s of starts.slice(-MAX_WINDOWS)) {
    const history = daily.slice(Math.max(0, s - HISTORY_DAYS), s);
    const window = daily.slice(s, s + BACKTEST_DAYS);
    const actual = window.reduce((sum, d) => sum + d.micros, 0);
    const range = forecastRange(history, window.map((d) => d.date), { seed: `${seed}:${window[0]!.date}`, coverage });
    if (range.low <= actual && actual <= range.high) hits++;
    misses.push(Math.abs(range.mid - actual));
  }
  misses.sort((a, b) => a - b);
  return { windows: misses.length, hits, typicalMissMicros: misses.length ? quantile(misses, 0.5) : null };
}
