import type { Metadata } from 'next';
import { SectionHeader } from '~/components/section-header';
import { TeamLogText } from '~/components/team-log-text';
import { api, ApiError, developerOnly } from '~/lib/api';
import { teamLogQuery, type TeamLogSearch } from '~/lib/team-log-query';

export const metadata: Metadata = { title: 'Team log' };

const field = 'border-line-strong bg-bg-elev mt-1 w-full rounded-md border px-2 py-1.5 text-sm';
const label = 'text-fg-subtle block font-mono text-xs uppercase';

export default async function TeamLogPage({ searchParams }: { searchParams: Promise<TeamLogSearch> }) {
  const me = await developerOnly();
  const search = await searchParams;
  const query = teamLogQuery(search);
  const markdown = await api.teamLog(me.repoId, query).catch((err: unknown) => (err instanceof ApiError ? err : Promise.reject(err)));
  return (
    <>
      <SectionHeader
        index="06"
        label="Team log"
        title="Team log"
        line={<>Every session teammates shared on this repo, in full: what your agent gets from <code className="font-mono text-sm">sprintdigest mcp</code> or <code className="font-mono text-sm">sprintdigest team-log</code>.</>}
      />
      <form method="get" className="border-line mt-8 grid max-w-4xl gap-4 rounded-lg border p-4 sm:grid-cols-3">
        {(
          [
            ['path', 'Path', 'e.g. src/auth'],
            ['ticket', 'Ticket', 'e.g. PROJ-142'],
            ['developer', 'Developer id', 'e.g. alice'],
          ] as const
        ).map(([name, text, hint]) => (
          <div key={name}>
            <label htmlFor={name} className={label}>
              {text}
            </label>
            <input id={name} name={name} defaultValue={search[name]} placeholder={hint} className={field} />
          </div>
        ))}
        <div>
          <label htmlFor="since" className={label}>
            Since
          </label>
          <input id="since" name="since" type="date" defaultValue={search.since} className={field} />
        </div>
        <div>
          <label htmlFor="until" className={label}>
            Until (not included)
          </label>
          <input id="until" name="until" type="date" defaultValue={search.until} className={field} />
        </div>
        <div>
          <label htmlFor="order" className={label}>
            Order
          </label>
          <select id="order" name="order" defaultValue={search.order ?? 'newest'} className={field}>
            <option value="newest">Newest first</option>
            <option value="ticket">By ticket</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-4 sm:col-span-3">
          <button type="submit" className="border-line-strong hover:bg-bg-subtle rounded-md border px-3 py-1.5 text-sm">
            Show
          </button>
          <a href={`/team-log/download?${new URLSearchParams(query)}`} className="text-sm underline underline-offset-4">
            Download as Markdown
          </a>
        </div>
      </form>
      <section aria-label="The log" className="mt-8 max-w-4xl">
        {markdown instanceof ApiError ? <p role="alert" className="text-amber text-sm">{markdown.message}</p> : <TeamLogText markdown={markdown} />}
      </section>
    </>
  );
}
