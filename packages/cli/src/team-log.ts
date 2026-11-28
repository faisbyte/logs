import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { ensureDigestDir, formatTime, type PushTarget, type TeamLogOptions } from '@digest/core';
import type { CliContext } from './cli.js';
import { connect } from './tickets.js';

// sprintdigest team-log (Phase 14, DECISIONS.md D112, D113): every session teammates shared, in full, from the server.
// The whole log is kept in .digest/team-log.md (gitignored), so it still works offline.

export interface TeamLogFlags {
  repo?: string;
  path?: string;
  ticket?: string;
  developer?: string;
  since?: string;
  until?: string;
  order?: string;
  maxWords?: string;
  out?: string;
}

export const teamLogCopy = (repoRoot: string) => join(repoRoot, '.digest', 'team-log.md');

/** A date (midnight UTC) or an ISO date-time. */
const isoDay = (value: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00.000Z` : value;
  return /^\d{4}-\d{2}-\d{2}T/.test(date) && !Number.isNaN(Date.parse(date)) ? new Date(date).toISOString() : null;
};

/** The flags as the server's options, or the first problem with them. */
export function teamLogOptions(flags: Omit<TeamLogFlags, 'repo' | 'out'>): { options: TeamLogOptions } | { error: string } {
  const options: TeamLogOptions = {};
  if (flags.order !== undefined) {
    if (flags.order !== 'newest' && flags.order !== 'ticket') return { error: '--order must be newest or ticket.' };
    options.order = flags.order;
  }
  if (flags.maxWords !== undefined) {
    if (!/^[1-9]\d{0,6}$/.test(flags.maxWords)) return { error: '--max-words must be a whole number from 1.' };
    options.maxWords = Number(flags.maxWords);
  }
  for (const key of ['since', 'until'] as const) {
    if (flags[key] === undefined) continue;
    const at = isoDay(flags[key]!);
    if (!at) return { error: '--since and --until must be dates such as 2026-03-01, or ISO date-times.' };
    options[key] = at;
  }
  for (const key of ['path', 'ticket', 'developer'] as const) if (flags[key] !== undefined) options[key] = flags[key];
  return { options };
}

/** Fetches the whole log and keeps it as the local copy; the copy is left alone when the store can't be reached. */
export async function refreshTeamLog(target: PushTarget, repoId: string, repoRoot: string): Promise<string | null> {
  const whole = await target.teamLog(repoId, {});
  if (whole.status !== 'ok') return null;
  ensureDigestDir(repoRoot);
  writeFileSync(teamLogCopy(repoRoot), whole.markdown);
  return whole.markdown;
}

export async function teamLogCommand(flags: TeamLogFlags, ctx: CliContext): Promise<number> {
  const c = connect('team-log', flags.repo, ctx);
  if ('exit' in c) return c.exit;
  const parsed = teamLogOptions(flags);
  if ('error' in parsed) return c.fail(parsed.error);
  let out: string | null = null;
  if (flags.out !== undefined) {
    out = resolve(c.repoRoot, flags.out);
    if (relative(c.repoRoot, out).startsWith('..')) return c.fail('--out must be a path inside the repo.');
    if (!existsSync(dirname(out))) return c.fail(`${relative(c.repoRoot, dirname(out))} does not exist; create it first.`);
  }

  let markdown: string;
  try {
    const filtered = Object.keys(parsed.options).length > 0;
    const result = await c.target.teamLog(c.repoId, parsed.options);
    if (result.status === 'invalid') return c.fail(result.reason);
    if (result.status !== 'ok') return c.fail(`the store refused the token: ${result.reason}`);
    markdown = result.markdown;
    if (filtered) await refreshTeamLog(c.target, c.repoId, c.repoRoot);
    else writeFileSync(join(ensureDigestDir(c.repoRoot), 'team-log.md'), markdown);
  } catch (err) {
    const copy = teamLogCopy(c.repoRoot);
    if (!existsSync(copy)) return c.fail(`${(err as Error).message} No copy of the team log is kept here yet.`);
    const fetched = formatTime(statSync(copy).mtime.toISOString(), ctx.timeZone);
    ctx.stderr(`sprintdigest team-log: the shared store is unreachable, so this is the whole log as fetched at ${fetched}${ctx.timeZone ? ` ${ctx.timeZone}` : ''}; filters are not applied offline.\n`);
    markdown = readFileSync(copy, 'utf8');
  }
  if (!out) return (ctx.stdout(markdown), 0);
  writeFileSync(out, markdown);
  ctx.stdout(`Wrote ${relative(c.repoRoot, out)}\n`);
  return 0;
}
