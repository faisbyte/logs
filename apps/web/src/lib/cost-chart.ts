import type { CostSession } from '@digest/core';

// What each day of a period cost, for the Cost page's chart: work in the shared repo, and work anywhere else.

export type DayTotal = { date: string; shared: number; elsewhere: number };

const DAY = 86_400_000;

/** Every day from `from` up to `to` (not included), oldest first; a day with no sessions is a zero. */
export function dailyTotals(sessions: CostSession[], from: string, to: string): DayTotal[] {
  const days = new Map<string, DayTotal>();
  for (let t = Date.parse(from.slice(0, 10)); t < Date.parse(to.slice(0, 10)); t += DAY) {
    const date = new Date(t).toISOString().slice(0, 10);
    days.set(date, { date, shared: 0, elsewhere: 0 });
  }
  for (const s of sessions) {
    const day = days.get(s.date);
    if (!day || s.micros === null) continue;
    if (s.place === 'shared') day.shared += s.micros;
    else day.elsewhere += s.micros;
  }
  return [...days.values()];
}

/** A round top for the chart's scale: 1, 2 or 5 times a power of ten, in micro-dollars. */
export function scaleTop(micros: number): number {
  if (micros <= 0) return 1_000_000;
  const power = 10 ** Math.floor(Math.log10(micros));
  return [1, 2, 5, 10].map((m) => m * power).find((n) => n >= micros)!;
}
