import type { Period, Sprint } from '~/lib/api';

export type CostSearch = { sprint?: string; from?: string; to?: string; developer?: string; place?: string };

const DAY = 86_400_000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The period asked for, or the last 30 days. */
export function costPeriod(search: CostSearch, now: Date): Period {
  if (search.sprint) return { sprint: search.sprint };
  if (search.from && search.to) return { from: search.from, to: search.to };
  return { from: day(now.getTime() - 29 * DAY), to: day(now.getTime() + DAY) };
}

export type CostPreset = { label: string; search: CostSearch; current: boolean };

/** One-click periods: the last 30 days (the default), this month so far, and the three latest sprints. */
export function costPresets(search: CostSearch, sprints: Sprint[], now: Date): CostPreset[] {
  const month = { from: `${day(now.getTime()).slice(0, 7)}-01`, to: day(now.getTime() + DAY) };
  const custom = Boolean(search.from && search.to);
  return [
    { label: 'Last 30 days', search: {}, current: !search.sprint && !custom },
    { label: 'This month', search: month, current: !search.sprint && search.from === month.from && search.to === month.to },
    ...[...sprints]
      .sort((a, b) => b.from.localeCompare(a.from))
      .slice(0, 3)
      .map((s) => ({ label: s.name, search: { sprint: s.name }, current: search.sprint === s.name })),
  ];
}
