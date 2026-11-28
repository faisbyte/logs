import type { BudgetStatus, PeriodForecast, RepoForecastResult } from '@digest/core';
import { StatusPill } from '~/components/status-pill';
import { usd } from '~/lib/cost-format';

// The repo forecast (Phase 13, D110): a total and a range for the month and the sprint under way. It names no developer,
// and it states where a budget stands without advising anything.

const BUDGET: Record<BudgetStatus, string> = { within: 'Within', 'may-exceed': 'Might go over', 'likely-over': 'Likely to go over', over: 'Already over' };

function Period({ name, p, children }: { name: string; p: PeriodForecast; children?: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-fg-subtle font-mono text-xs uppercase">{name}</h3>
      <p className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{`${usd(p.low)} to ${usd(p.high)}`}</p>
      <p className="text-fg-muted text-sm">{`most likely ${usd(p.mid)}`}</p>
      <p className="text-fg-muted mt-1 text-sm">{`${usd(p.spentMicros)} spent so far, ${usd(p.thisRepoMicros)} of it on work in this repo.`}</p>
      {children}
    </div>
  );
}

export function ForecastPanel({ result }: { result: Extract<RepoForecastResult, { status: 'ok' | 'not-enough-data' }> }) {
  return (
    <section aria-labelledby="forecast" className="border-line rounded-lg border p-5">
      <h2 id="forecast" className="text-lg font-semibold">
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
      <div className="mt-4 grid gap-6 sm:grid-cols-2">
        <Period name="This month" p={f.month}>
          {budget ? (
            <p className="mt-2">
              <StatusPill tone={budget.status === 'within' ? 'safe' : 'attention'}>{`${BUDGET[budget.status]} the ${usd(budget.micros)} budget`}</StatusPill>
            </p>
          ) : null}
        </Period>
        {f.sprint ? <Period name={f.sprint.name} p={f.sprint} /> : null}
      </div>
      <div className="text-fg-muted mt-4 space-y-1 text-sm">
        <p>{windows ? `Past 4-week forecasts landed in their range ${hits} of ${windows} times.` : 'No past forecasts to check yet.'}</p>
        {f.widened ? <p>The range is wider than usual, because past forecasts missed too often.</p> : null}
        <p>{`Estimated from the last ${f.historyDays} days of the ${f.developers} developers registered now, as of ${f.asOf}. Subscription amounts are API-equivalent, not money spent.`}</p>
        {f.unpricedRequests ? <p>{`${f.unpricedRequests} requests have no price set, so they are not counted.`}</p> : null}
      </div>
    </>
  );
}
