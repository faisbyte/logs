import { scaleTop, type DayTotal } from '~/lib/cost-chart';
import { usd } from '~/lib/cost-format';
import { dayAndMonth, shortDay } from '~/lib/dates';

// The Cost page's main chart: one column per day, work in the shared repo in ink, work anywhere else in a lighter tone
// stacked on top. Neutral on purpose: work elsewhere is a question to ask, not a warning (D106). Every day is also
// written out for screen readers, so the bars are never the only way to read it.

/** Whole dollars as "$5", anything else to the cent, so a half-way line reads "$2.50", never a rounded "$3". */
const axis = (micros: number) => (micros % 1_000_000 === 0 ? `$${(micros / 1e6).toLocaleString('en-US')}` : usd(micros));
const pct = (part: number, whole: number) => `${whole ? +((part / whole) * 100).toFixed(2) : 0}%`;

function describe(d: DayTotal): string {
  const total = usd(d.shared + d.elsewhere);
  if (d.shared && d.elsewhere) return `${shortDay(d.date)}: ${total}, ${usd(d.shared)} in the shared repo and ${usd(d.elsewhere)} elsewhere`;
  if (d.elsewhere) return `${shortDay(d.date)}: ${total}, all of it elsewhere`;
  return `${shortDay(d.date)}: ${total}`;
}

export function CostChart({ days }: { days: DayTotal[] }) {
  const most = Math.max(0, ...days.map((d) => d.shared + d.elsewhere));
  const top = scaleTop(most);
  const anyElsewhere = days.some((d) => d.elsewhere > 0);
  // Label about six days along the bottom, always the first and the last.
  const every = Math.max(1, Math.ceil(days.length / 6));
  const labelled = (i: number) => i === days.length - 1 || (i % every === 0 && days.length - 1 - i >= every / 2);

  return (
    <figure aria-labelledby="cost-chart-title" className="border-line bg-bg-elev rounded-2xl border p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <figcaption id="cost-chart-title" className="text-[15px] font-medium">
          Cost by day
        </figcaption>
        {anyElsewhere ? (
          <p className="text-fg-muted flex gap-4 text-[13px]">
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="bar-shared size-2.5 rounded-[3px]" />
              Shared repo
            </span>
            <span className="flex items-center gap-2">
              <span aria-hidden="true" className="bar-elsewhere size-2.5 rounded-[3px]" />
              Elsewhere
            </span>
          </p>
        ) : null}
      </div>

      {most === 0 ? (
        <p className="text-fg-muted mt-6 text-sm">Nothing recorded in this period.</p>
      ) : (
        <div className="mt-6 grid grid-cols-[auto_1fr] gap-x-3">
          {/* The scale: top, middle and zero, on hairlines behind the bars. */}
          <div aria-hidden="true" className="text-fg-subtle relative h-56 w-14 font-mono text-[11px] tabular-nums sm:h-64">
            {[top, top / 2, 0].map((v, i) => (
              <span key={v} data-axis="" className="absolute right-0 -translate-y-1/2" style={{ top: `${i * 50}%` }}>
                {axis(v)}
              </span>
            ))}
          </div>
          <div className="relative min-w-0">
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-56 sm:h-64">
              {[0, 50, 100].map((t) => (
                <span key={t} className={`absolute inset-x-0 border-t ${t === 100 ? 'border-line-strong' : 'border-line border-dashed'}`} style={{ top: `${t}%` }} />
              ))}
            </div>
            <ol className="relative grid h-56 items-end sm:h-64" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))`, columnGap: days.length > 45 ? '1px' : '3px' }}>
              {days.map((d) => (
                <li key={d.date} title={describe(d)} className="group flex h-full flex-col justify-end">
                  <span className="sr-only">{describe(d)}</span>
                  <span aria-hidden="true" className="flex flex-col justify-end overflow-hidden rounded-t-[3px] transition-opacity duration-150 group-hover:opacity-80" style={{ height: pct(d.shared + d.elsewhere, top) }}>
                    {d.elsewhere ? <span className="bar-elsewhere block" style={{ height: pct(d.elsewhere, d.shared + d.elsewhere) }} /> : null}
                    {d.shared ? <span className="bar-shared block flex-1" /> : null}
                  </span>
                </li>
              ))}
            </ol>
            <div aria-hidden="true" className="text-fg-subtle mt-2 grid font-mono text-[11px]" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
              {days.map((d, i) => (
                <span key={d.date} className="overflow-visible whitespace-nowrap">
                  {labelled(i) ? dayAndMonth(d.date) : ''}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </figure>
  );
}
