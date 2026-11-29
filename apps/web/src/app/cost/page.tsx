import { COST_NOTICE } from '@digest/core';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { CostChart } from '~/components/cost-chart';
import { CostSessions } from '~/components/cost-sessions';
import { CostBreakdown, CostTotals } from '~/components/cost-summary';
import { ForecastPanel } from '~/components/forecast-panel';
import { SectionHeader } from '~/components/section-header';
import { api, ApiError, viewer } from '~/lib/api';
import { flagSession, replyToFlag, settleFlag } from '~/lib/cost-actions';
import { dailyTotals } from '~/lib/cost-chart';
import { PLACE } from '~/lib/cost-format';
import { costPeriod, costPresets, type CostSearch } from '~/lib/cost-period';
import { dayAndMonth } from '~/lib/dates';
import { button, field, fieldLabel, segment, segmentGroup } from '~/lib/ui';

export const metadata: Metadata = { title: 'Cost' };

const DAY = 86_400_000;
/** "6 Apr to 19 Apr 2026": the last day included, as people say it. */
const span = (from: string, to: string) => {
  const last = new Date(Date.parse(to.slice(0, 10)) - DAY).toISOString().slice(0, 10);
  return `${dayAndMonth(from)} to ${dayAndMonth(last)} ${last.slice(0, 4)}`;
};

export default async function CostPage({ searchParams }: { searchParams: Promise<CostSearch> }) {
  const me = await viewer();
  if (!me) redirect('/sign-in');
  if (me.costAccess !== 'all' && me.costAccess !== 'own') notFound();
  const search = await searchParams;
  const now = new Date();
  const period = costPeriod(search, now);
  const sprints = await api.sprints(me.repoId);
  const report = await api.cost(me.repoId, period).catch((err: unknown) => (err instanceof ApiError ? err : Promise.reject(err)));
  // The forecast is for people with cost access (D110); a developer's own view has none.
  const forecast = me.costAccess === 'all' ? await api.forecast(me.repoId).catch((err: unknown) => (err instanceof ApiError ? err : Promise.reject(err))) : null;

  const query = (over: CostSearch) => new URLSearchParams(Object.entries(over).filter((e): e is [string, string] => Boolean(e[1])));
  const href = (over: CostSearch) => `/cost?${query({ ...period, developer: search.developer, place: search.place, ...over })}`;
  const presets = costPresets(search, sprints, now);
  const custom = !presets.some((p) => p.current);
  const all = me.costAccess === 'all';
  return (
    <>
      <SectionHeader
        title={all ? 'AI cost' : 'Your AI cost'}
        line={all ? 'What AI development cost on this repo, by developer, day and session. Developers see their own rows exactly as you do.' : 'Your own AI cost, exactly as managers and POs with cost access see it.'}
      />

      {forecast instanceof ApiError ? (
        <p role="alert" className="text-amber mt-8 text-sm">{forecast.message}</p>
      ) : forecast ? (
        <div className="mt-8">
          <ForecastPanel result={forecast} />
        </div>
      ) : null}

      <div className="mt-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <nav aria-label="Period">
          <ul className={segmentGroup}>
            {presets.map((p) => (
              <li key={p.label}>
                <Link href={`/cost?${query(p.search)}`} aria-current={p.current ? 'true' : undefined} className={`block ${segment(p.current)}`}>
                  {p.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {report instanceof ApiError ? null : <p className="text-fg-muted text-sm tabular-nums">{span(report.from, report.to)}</p>}
      </div>
      <details open={custom} className="group mt-3">
        <summary className="text-fg-muted hover:text-fg w-fit cursor-pointer text-sm">Another sprint or dates</summary>
        <form method="get" className="mt-3 grid max-w-3xl gap-3 sm:grid-cols-[1fr_1fr_1fr_auto] sm:items-end">
          <div>
            <label htmlFor="sprint" className={fieldLabel}>
              Sprint
            </label>
            <select id="sprint" name="sprint" defaultValue={search.sprint ?? ''} className={field}>
              <option value="">{sprints.length ? 'Choose a sprint' : 'No sprints yet'}</option>
              {sprints.map((s) => (
                <option key={s.name} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="from" className={fieldLabel}>
              From
            </label>
            <input id="from" name="from" type="date" defaultValue={'from' in period ? period.from : ''} className={field} />
          </div>
          <div>
            <label htmlFor="to" className={fieldLabel}>
              To (not included)
            </label>
            <input id="to" name="to" type="date" defaultValue={'to' in period ? period.to : ''} className={field} />
          </div>
          <button type="submit" className={button}>
            Show
          </button>
        </form>
      </details>

      {report instanceof ApiError ? (
        <p role="alert" className="text-amber mt-6 text-sm">{report.message}</p>
      ) : (
        <>
          <section aria-label="Totals" className="mt-6">
            <CostTotals report={report} />
          </section>
          <div className="mt-6">
            <CostChart days={dailyTotals(report.sessions, report.from, report.to)} />
          </div>
          <section aria-label="Breakdown" className="mt-12">
            <CostBreakdown report={report} hrefFor={(developer) => `${href({ developer })}#sessions`} />
          </section>
          <section aria-labelledby="sessions" className="mt-12">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="sessions" className="text-xl font-medium">
                Sessions
              </h2>
              <a href={`/cost/export?${query(period as CostSearch)}`} className="text-fg-muted hover:text-fg text-sm underline underline-offset-4">
                Download as CSV
              </a>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
              <nav aria-label="Where the work was">
                <ul className={segmentGroup}>
                  {[['', 'Everywhere'] as const, ...(Object.entries(PLACE) as [string, string][])].map(([place, name]) => {
                    const current = (search.place ?? '') === place;
                    return (
                      <li key={place}>
                        <Link href={`${href({ place })}#sessions`} aria-current={current ? 'true' : undefined} className={`block ${segment(current)}`}>
                          {name}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>
              {search.developer && all ? (
                <p className="text-fg-muted text-sm">
                  {`Only ${report.developers.find((d) => d.developerId === search.developer)?.developerName ?? search.developer}. `}
                  <Link href={`${href({ developer: '' })}#sessions`} className="text-fg underline underline-offset-4">
                    Show everyone
                  </Link>
                </p>
              ) : null}
            </div>
            <div className="mt-4">
              <CostSessions
                sessions={report.sessions.filter((s) => (!search.place || s.place === search.place) && (!search.developer || s.developerId === search.developer))}
                scope={report.scope}
                flag={flagSession}
                reply={replyToFlag}
                settle={settleFlag}
              />
            </div>
          </section>
        </>
      )}

      <section aria-labelledby="notice" className="border-line mt-16 max-w-3xl border-t pt-6">
        <h2 id="notice" className="text-sm font-medium">
          What is recorded, and who sees it
        </h2>
        <p className="text-fg-muted mt-2 text-sm leading-relaxed">{COST_NOTICE}</p>
        <p className="text-fg-muted mt-2 text-sm leading-relaxed">Work outside shared repos can be a new project, a test folder or another team’s repo. Cost alone can’t say what it was for, so ask before assuming.</p>
      </section>
    </>
  );
}
