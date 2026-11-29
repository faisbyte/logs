import type { CostReport } from '@digest/core';
import Link from 'next/link';
import { PLACE, usd } from '~/lib/cost-format';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const ELSEWHERE = ['company', 'outside', 'unknown'] as const;

function Stat({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="bg-bg-elev p-5">
      <dt className="text-fg-muted text-[13px]">{label}</dt>
      <dd className="mt-2 text-[1.75rem] leading-none font-medium tabular-nums">{value}</dd>
      {children ? <dd className="text-fg-subtle mt-2 text-[13px] tabular-nums">{children}</dd> : null}
    </div>
  );
}

/** The period's figures: the total, the shared repo, everywhere else, and how much was on subscriptions. */
export function CostTotals({ report }: { report: CostReport }) {
  const elsewhere = ELSEWHERE.reduce((sum, p) => sum + report.places[p], 0);
  const parts = ELSEWHERE.filter((p) => report.places[p] > 0).map((p) => `${usd(report.places[p])} ${PLACE[p].toLowerCase()}`);
  return (
    <>
      <dl className="border-line bg-line grid gap-px overflow-hidden rounded-2xl border sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Estimated total" value={usd(report.totalMicros)} />
        <Stat label="Shared repo" value={usd(report.places.shared)} />
        <Stat label="Elsewhere" value={usd(elsewhere)}>
          {parts.length ? parts.join(', ') : null}
        </Stat>
        <Stat label="On subscriptions" value={usd(report.billing.subscription)}>
          {report.billing.subscription > 0 ? 'API-equivalent' : null}
        </Stat>
      </dl>
      <div className="text-fg-muted mt-3 space-y-1 text-[13px]">
        {report.billing.subscription > 0 ? <p>{`${usd(report.billing.subscription)} of this was on subscriptions: an API-equivalent estimate, not money spent.`}</p> : null}
        {report.billing.unknown > 0 ? <p>{`${usd(report.billing.unknown)} has no billing type set, so it may or may not be money spent.`}</p> : null}
        {report.unpricedRequests ? (
          <p>{`${count(report.unpricedRequests, 'request has', 'requests have')} no price set, so ${report.unpricedRequests === 1 ? 'it is' : 'they are'} not in the total.`}</p>
        ) : null}
      </div>
    </>
  );
}

const cell = 'num text-fg-muted';

/** Developers in name order, never by amount; tickets and models for this repo's period. */
export function CostBreakdown({ report, hrefFor }: { report: CostReport; hrefFor: (developerId: string) => string }) {
  return (
    <div className="grid items-start gap-x-10 gap-y-8 lg:grid-cols-2">
      {report.scope === 'all' && report.developers.length ? (
        <table className="data-table w-full text-sm">
          <caption className="text-fg-muted mb-2 text-left text-sm font-medium whitespace-nowrap">Cost by developer</caption>
          <thead>
            <tr>
              <th scope="col">Developer</th>
              <th scope="col" className="num">Sessions</th>
              <th scope="col" className="num">Estimated</th>
            </tr>
          </thead>
          <tbody>
            {report.developers.map((d) => (
              <tr key={d.developerId}>
                <td data-label="Developer">
                  <Link href={hrefFor(d.developerId)} className="row-link text-fg font-medium underline-offset-4 hover:underline">
                    {d.developerName}
                  </Link>
                </td>
                <td data-label="Sessions" className={cell}>{d.sessions}</td>
                <td data-label="Estimated" className={cell}>{usd(d.micros)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {report.tickets.length ? (
        <table className="data-table w-full text-sm">
          <caption className="text-fg-muted mb-2 text-left text-sm font-medium whitespace-nowrap">Cost by ticket</caption>
          <thead>
            <tr>
              <th scope="col">Ticket</th>
              <th scope="col">Title</th>
              <th scope="col" className="num">Estimated</th>
            </tr>
          </thead>
          <tbody>
            {report.tickets.map((t) => (
              <tr key={t.ticket ?? ''}>
                <td data-label="Ticket" className={t.ticket ? 'font-mono' : 'text-fg-muted'}>{t.ticket ?? 'No ticket'}</td>
                <td data-label="Title" className="text-fg-muted">{t.title ?? (t.ticket ? 'No title' : 'Not linked by an approved summary')}</td>
                <td data-label="Estimated" className={cell}>{usd(t.micros)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {report.models.length ? (
        <table className="data-table w-full text-sm">
          <caption className="text-fg-muted mb-2 text-left text-sm font-medium whitespace-nowrap">Cost by model</caption>
          <thead>
            <tr>
              <th scope="col">Model</th>
              <th scope="col" className="num">Estimated</th>
            </tr>
          </thead>
          <tbody>
            {report.models.map((m) => (
              <tr key={m.model}>
                <td data-label="Model" className="font-mono text-xs break-all">{m.model}</td>
                <td data-label="Estimated" className={cell}>{usd(m.micros)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
