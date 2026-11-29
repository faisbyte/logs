import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SectionHeader } from '~/components/section-header';
import { TicketTimeline } from '~/components/ticket-timeline';
import { api, developerOnly } from '~/lib/api';

export const metadata: Metadata = { title: 'Ticket' };

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default async function TicketPage({ params }: { params: Promise<{ key: string }> }) {
  const me = await developerOnly();
  const key = decodeURIComponent((await params).key);
  const [summaries, report] = await Promise.all([api.ticketSummaries(me.repoId, key), api.tickets(me.repoId)]);
  if (!summaries.length) notFound();
  const title = report.sprints.flatMap((g) => g.tickets).find((t) => t.key === key)?.title ?? null;
  const developers = new Set(summaries.map((s) => s.developerId)).size;
  return (
    <div className="max-w-3xl">
      <nav aria-label="Breadcrumb" className="text-fg-muted text-sm">
        <Link href="/tickets" className="hover:text-fg underline-offset-4 hover:underline">
          Tickets
        </Link>
        <span aria-hidden="true" className="text-fg-subtle px-2">/</span>
        <span className="text-fg font-mono text-[13px]">{key}</span>
      </nav>
      <div className="mt-3">
        <SectionHeader
          title={title ?? key}
          line={`${count(summaries.length, 'approved summary', 'approved summaries')} from ${count(developers, 'developer', 'developers')}, oldest first.`}
        />
      </div>
      <div className="mt-8">
        <TicketTimeline summaries={summaries} />
      </div>
    </div>
  );
}
