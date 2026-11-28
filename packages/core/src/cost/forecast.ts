import { createHash } from 'node:crypto';
import type { Identity } from '../shared/store.js';
import type { SharedStore } from '../shared/tickets.js';
import { costAccess, pricer } from './report.js';
import type { CostStore } from './store.js';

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
    const redrawn = new Map([...new Set(pools)].map((p) => [p, p.map(() => pick(p))]));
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

const WIDEN_BELOW = 0.7;
const MIN_WINDOWS = 4;
/** Days of past data read for the backtest: enough for its weekly windows. */
const BACKTEST_SPAN = HISTORY_DAYS + (MAX_WINDOWS - 1) * BACKTEST_STEP + BACKTEST_DAYS;

/** The month budget: within, may exceed (inside the range), likely over (below the range), or already over. */
export type BudgetStatus = 'within' | 'may-exceed' | 'likely-over' | 'over';

export interface PeriodForecast extends Range {
  from: string;
  to: string;
  /** Spent before today by everyone registered on the repo, including developers since removed. */
  spentMicros: number;
  /** The part of that spent on work in this repo. */
  thisRepoMicros: number;
}

export interface RepoForecast {
  repoId: string;
  /** Today (UTC): spending before it is counted, and it is the first day forecast. */
  asOf: string;
  /** The share of simulated totals the range holds: 0.8, or 0.9 once it has been widened. */
  coverage: number;
  widened: boolean;
  historyDays: number;
  /** Developers registered now, whose history the forecast is drawn from. */
  developers: number;
  unpricedRequests: number;
  month: PeriodForecast & { budget: { micros: number; status: BudgetStatus } | null };
  sprint: (PeriodForecast & { name: string }) | null;
  accuracy: Accuracy;
}

export type RepoForecastResult = { status: 'ok'; forecast: RepoForecast } | { status: 'not-enough-data'; historyDays: number; neededDays: number } | { status: 'none' | 'off' };

/** A repo's monthly budget, or none. */
export const setBudget = (store: CostStore, repoId: string, micros: number | null) =>
  micros === null ? store.removeCostConfig('budget', repoId) : store.putCostConfig('budget', repoId, { repoId, monthlyMicros: micros });

/** The first whole day of tracking. */
const firstDay = (enabledAt: string) => (enabledAt.endsWith('T00:00:00.000Z') ? enabledAt.slice(0, 10) : toDay(ms(enabledAt.slice(0, 10)) + DAY));
const ceilDay = (iso: string) => (iso.endsWith('T00:00:00.000Z') ? iso.slice(0, 10) : toDay(ms(iso.slice(0, 10)) + DAY));

/**
 * The repo's AI cost for the rest of this month and of the sprint under way (D110): what everyone registered on it has
 * spent so far, plus a range for the days left, drawn from the developers registered now. For readers with cost access.
 */
export async function repoForecast(store: SharedStore, who: Identity, now: Date): Promise<RepoForecastResult> {
  const access = await costAccess(store, who);
  if (access === 'off') return { status: 'off' };
  if (access !== 'all' || who.role !== 'reader') return { status: 'none' };
  return forecastFor(store, who.repoId, now);
}

/** The forecast without an access check: for the admin's command, and for repoForecast once access is settled. */
export async function forecastFor(store: SharedStore, repoId: string, now: Date): Promise<RepoForecastResult> {
  const today = toDay(now.getTime());
  const enabled = (await store.costConfig('repo')).find((r) => r.repoId === repoId);
  if (!enabled) return { status: 'off' };
  const start = firstDay(enabled.enabledAt);
  const tracked = daysBetween(start, today);
  if (tracked.length < MIN_HISTORY_DAYS) return { status: 'not-enough-data', historyDays: tracked.length, neededDays: MIN_HISTORY_DAYS };

  const accounts = (await store.costConfig('account')).filter((a) => a.repoId === repoId);
  const everyone = [...new Set(accounts.map((a) => a.developerId))];
  const current = new Set(accounts.filter((a) => !a.removedAt).map((a) => a.developerId));
  const monthFrom = `${today.slice(0, 7)}-01`;
  const monthTo = toDay(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 1));
  const sprint = (await store.sprints(repoId)).find((s) => Date.parse(s.from) <= now.getTime() && now.getTime() < Date.parse(s.to)) ?? null;
  const readFrom = [toDay(ms(today) - BACKTEST_SPAN * DAY), monthFrom, ...(sprint ? [sprint.from.slice(0, 10)] : [])].sort()[0]!;
  const records = await store.usage({ developerIds: everyone, from: `${readFrom > start ? readFrom : start}T00:00:00.000Z`, to: `${today}T00:00:00.000Z` });

  const priceOf = pricer(await store.costConfig('price'));
  const byDay = new Map<string, number>();
  let unpricedRequests = 0;
  const spent = (from: string) => {
    let total = 0;
    let here = 0;
    for (const r of records) {
      if (r.at < `${from}T00:00:00.000Z`) continue;
      const micros = priceOf(r) ?? 0;
      total += micros;
      if (r.repoId === repoId) here += micros;
    }
    return { spentMicros: total, thisRepoMicros: here };
  };
  for (const r of records) {
    const micros = priceOf(r);
    if (micros === null) unpricedRequests++;
    if (current.has(r.developerId)) byDay.set(r.at.slice(0, 10), (byDay.get(r.at.slice(0, 10)) ?? 0) + (micros ?? 0));
  }
  const series = tracked.slice(-BACKTEST_SPAN).map((date) => ({ date, micros: byDay.get(date) ?? 0 }));
  const history = series.slice(-HISTORY_DAYS);

  const seed = `${repoId}:${today}`;
  const accuracy = backtest(series, { seed });
  const widened = accuracy.windows >= MIN_WINDOWS && accuracy.hits / accuracy.windows < WIDEN_BELOW;
  const coverage = widened ? 0.9 : 0.8;
  const period = (from: string, to: string, key: string): PeriodForecast => {
    const so = spent(from > start ? from : start);
    const range = forecastRange(history, daysBetween(today, to), { seed: `${seed}:${key}`, coverage });
    return { from, to, ...so, low: so.spentMicros + range.low, mid: so.spentMicros + range.mid, high: so.spentMicros + range.high };
  };

  const month = period(monthFrom, monthTo, 'month');
  const [set] = (await store.costConfig('budget')).filter((b) => b.repoId === repoId);
  const budget = set
    ? {
        micros: set.monthlyMicros,
        status: (month.spentMicros > set.monthlyMicros ? 'over' : month.low > set.monthlyMicros ? 'likely-over' : month.high > set.monthlyMicros ? 'may-exceed' : 'within') as BudgetStatus,
      }
    : null;
  return {
    status: 'ok',
    forecast: {
      repoId,
      asOf: today,
      coverage,
      widened,
      historyDays: history.length,
      developers: current.size,
      unpricedRequests,
      month: { ...month, budget },
      sprint: sprint ? { name: sprint.name, ...period(sprint.from.slice(0, 10), ceilDay(sprint.to), `sprint:${sprint.name}`) } : null,
      accuracy,
    },
  };
}
