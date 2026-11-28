import type { NextRequest } from 'next/server';
import { api, ApiError, viewer } from '~/lib/api';
import { teamLogQuery } from '~/lib/team-log-query';

// The team log as a Markdown file, for whoever may read it: the server decides, as it does for the page.
export async function GET(request: NextRequest) {
  const me = await viewer();
  if (!me) return new Response('Sign in first.\n', { status: 401 });
  try {
    const markdown = await api.teamLog(me.repoId, teamLogQuery(Object.fromEntries(request.nextUrl.searchParams)));
    return new Response(markdown, { headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'attachment; filename="team-log.md"', 'cache-control': 'no-store' } });
  } catch (err) {
    if (err instanceof ApiError) return new Response(`${err.message}\n`, { status: err.status });
    throw err;
  }
}
