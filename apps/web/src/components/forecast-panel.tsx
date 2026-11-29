import type { BudgetStatus, PeriodForecast, RepoForecastResult } from '@digest/core';
import { StatusPill } from '~/components/status-pill';
import { usd } from '~/lib/cost-format';

// The repo forecast (Phase 13, D110): a total and a range for the month and the sprint under way. It names no developer,
// and it states where a budget stands without advising anything.

const BUDGET: Record<BudgetStatus, string> = { within: 'Within', 'may-exceed': 'Might go over', 'likely-over': 'Likely to go over', over: 'Already over' };
const pct = (part: number, whole: number) => `${+((part / whole) * 100).toFixed(2)}%`;

/** Spent so far, the forecast range and the budget on one scale: the budget, or the top of the range if that is higher. */
function Meter({ p, budget, what }: { p: PeriodForecast; budget: number | null; what: string }) {
  const scale = Math.max(budget ?? 0, p.high, p.spentMicros) || 1;
  const label = `Spent ${usd(p.spentMicros)} so far; forecast ${usd(p.low)} to ${usd(p.high)} for ${what}${budget ? `; budget ${usd(budget)}` : ''}`;
  return (
    <>
      <div role="img" aria-label={label} className="relative mt-5 h-2.5">
        <span className="bg-bg-subtle border-line absolute inset-0 rounded-full border" />
        <span data-part="spent" className="bar-shared absolute inset-y-0 left-0 rounded-full" style={{ width: pct(p.spentMicros, scale) }} />
        <span data-part="range" className="bar-range absolute -inset-y-1 rounded-[4px]" style={{ left: pct(p.low, scale), width: pct(p.high - p.low, scale) }} />
        {budget ? <span data-part="budget" className="bg-fg absolute -inset-y-2 w-0.5 -translate-x-full rounded-full" style={{ left: pct(budget, scale) }} /> : null}
      </div>
      <p aria-hidden="true" data-testid="meter-scale" className="text-fg-subtle mt-2 flex justify-between font-mono text-[11px] tabular-nums">
        <span>$0</span>
        <span>{budget && budget >= scale ? `${usd(budget)} budget` : usd(scale)}</span>
      </p>
    </>
  );
}

function Period({ name, what, p, budget, children }: { name: string; what: string; p: PeriodForecast; budget: number | null; children?: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-fg-muted text-sm">{name}</h3>
      <p className="mt-2 text-[1.75rem] leading-none font-medium tabular-nums">{`${usd(p.low)} to ${usd(p.high)}`}</p>
      <p className="text-fg-muted mt-2 text-sm tabular-nums">{`most likely ${usd(p.mid)}`}</p>
      <Meter p={p} budget={budget} what={what} />
      <p className="text-fg-muted mt-4 text-sm tabular-nums">{`${usd(p.spentMicros)} spent so far, ${usd(p.thisRepoMicros)} of it on work in this repo.`}</p>
      {children}
    </div>
  );
}

export function ForecastPanel({ result }: { result: Extract<RepoForecastResult, { status: 'ok' | 'not-enough-data' }> }) {
  return (
    <section aria-labelledby="forecast" className="border-line bg-bg-elev rounded-2xl border p-5 sm:p-6">
      <h2 id="forecast" className="text-[15px] font-medium">
        Forecast
      </h2>
      {result.status === 'not-enough-data' ? (
        <p className="text-fg-muted mt-2 text-sm">{`Not enough data yet: ${result.historyDays} of ${result.neededDays} days of tracking. The forecast appears after 4 weeks.`}</p>
      ) : (
        <ForecastBody f={result.forecast} />
      )}
    </section>
  );
}

function ForecastBody({ f }: { f: Extract<RepoForecastResult, { status: 'ok' }>['forecast'] }) {
  const { windows, hits } = f.accuracy;
  const budget = f.month.budget;
  return (
    <>
      <div className={`mt-5 grid gap-8 ${f.sprint ? 'md:grid-cols-2' : ''}`}>
        <Period name="This month" what="the month" p={f.month} budget={budget?.micros ?? null}>
          {budget ? (
            <p className="mt-2">
              <StatusPill tone={budget.status === 'within' ? 'safe' : 'attention'}>{`${BUDGET[budget.status]} the ${usd(budget.micros)} budget`}</StatusPill>
            </p>
          ) : null}
        </Period>
        {f.sprint ? <Period name={f.sprint.name} what="the sprint" p={f.sprint} budget={null} /> : null}
      </div>
      <div className="border-line text-fg-subtle mt-6 space-y-1 border-t pt-4 text-[13px] leading-relaxed">
        <p>{windows ? `Past 4-week forecasts landed in their range ${hits} of ${windows} times.` : 'No past forecasts to check yet.'}</p>
        {f.widened ? <p>The range is wider than usual, because past forecasts missed too often.</p> : null}
        <p>{`Estimated from the last ${f.historyDays} days of the ${f.developers} developers registered now, as of ${f.asOf}. Subscription amounts are API-equivalent, not money spent.`}</p>
        {f.unpricedRequests ? <p>{`${f.unpricedRequests} requests have no price set, so they are not counted.`}</p> : null}
      </div>
    </>
  );
}
