import { createHash } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { AgentSchema, teamLog, repoForecast, costAccess, costReport, flagSession, ingestUsage, isIngestToken, onDemandReport, recordCommit, replyToFlag, settleFlag, READER_REFUSAL, reportEstimate, receivePush, ticketReport, type AuditAction, type DigestDeps, type Identity, type SharedStore, type StoredDigest, type SummaryRef, type TicketReportFilter } from '@digest/core';
import type { RateLimiter } from './rate-limit.js';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// The digest server's HTTP API (DECISIONS.md D43). Every request is authenticated by a per-developer, per-repo
// token and may only touch that token's repo. Logs carry method, path and status, never tokens or content.

const MAX_BODY_BYTES = 256 * 1024;
/** Agents batch hundreds of telemetry records into one request. */
const MAX_TELEMETRY_BYTES = 4 * 1024 * 1024;
const MAX_COST_DAYS = 400;

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function readJson(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<unknown> {
  // Refused before reading where the length is known, so the caller gets the answer instead of a dropped connection.
  if (Number(req.headers['content-length'] ?? 0) > limit) throw new HttpError(413, `request body over ${limit} bytes`);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, `request body over ${limit} bytes`);
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'request body is not valid JSON');
  }
}

const bearer = (req: IncomingMessage) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';
/** A dashboard session id from `Authorization: Session <id>` (D91). */
const sessionId = (req: IncomingMessage) => /^Session (\S+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '';

function dateParam(params: URLSearchParams, name: string, required: boolean): string | undefined {
  const value = params.get(name) ?? undefined;
  if (value === undefined) {
    if (required) throw new HttpError(400, `${name} is required`);
    return undefined;
  }
  if (Number.isNaN(Date.parse(value))) throw new HttpError(400, `${name} must be an ISO date`);
  return new Date(value).toISOString();
}

const PUSH_STATUS = { created: 201, unchanged: 200, conflict: 409, rejected: 422, unauthorized: 401, forbidden: 403 } as const;
const RETRACT_STATUS = { retracted: 200, already: 200, 'not-found': 404, forbidden: 403 } as const;
const LINK_STATUS = { created: 201, unchanged: 200, removed: 200, 'not-found': 404, forbidden: 403, rejected: 422, 'in-summary': 409 } as const;

/** The summary a ticket-link request names. Session and ticket travel in the body, so the logged path stays fixed. */
function linkTarget(body: unknown): { repoId: string; ref: SummaryRef; ticket: unknown } {
  const b = (body ?? {}) as { repoId?: unknown; agent?: unknown; sessionId?: unknown; ticket?: unknown };
  if (typeof b.repoId !== 'string' || !b.repoId) throw new HttpError(400, 'repoId is required');
  const agent = AgentSchema.safeParse(b.agent);
  if (!agent.success) throw new HttpError(400, `agent must be one of ${AgentSchema.options.join(', ')}`);
  if (typeof b.sessionId !== 'string' || !b.sessionId) throw new HttpError(400, 'sessionId is required');
  return { repoId: b.repoId, ref: { agent: agent.data, sessionId: b.sessionId }, ticket: b.ticket };
}

const COMMIT_STATUS = { recorded: 201, unchanged: 200, off: 404, invalid: 422 } as const;
const FLAG_STATUS = { ok: 200, forbidden: 403, 'not-found': 404, invalid: 422 } as const;

/** A response that isn't JSON: the team log's Markdown, or nothing for a client whose copy is current. */
class Text {
  constructor(
    readonly body: string,
    readonly headers: Record<string, string>,
  ) {}
}

const REPORT_STATUS = { 'cap-reached': 429, unavailable: 503, failed: 502 } as const;

/** from and to (dates or date-times; to is not included), or a sprint name. */
function periodFrom(get: (name: string) => unknown): TicketReportFilter {
  const date = (name: string) => {
    const value = get(name);
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new HttpError(400, `${name} must be an ISO date`);
    return new Date(value).toISOString();
  };
  const sprint = get('sprint');
  const [from, to] = [date('from'), date('to')];
  if (typeof sprint === 'string' && sprint && from === undefined && to === undefined) return { sprint };
  if ((sprint === undefined || sprint === null) && from !== undefined && to !== undefined) return { from, to };
  throw new HttpError(400, 'pass from and to, or sprint');
}

/** The list view leaves the text out. */
const listed = ({ markdown: _, ...rest }: StoredDigest) => rest;

export interface HandlerOptions {
  log?: (line: string) => void;
  /** How the server writes digests; without it, it serves only what it has already written. */
  digests?: Omit<DigestDeps, 'store'>;
  /** Requests a minute per caller (D101); none limits nothing. */
  rateLimit?: RateLimiter | null;
  /** The same for telemetry (D107). */
  telemetryLimit?: RateLimiter | null;
  /** The clock, for the forecast; tests pass a fixed one. */
  now?: () => Date;
}

/** Who is asking, for rate limiting: a hash of the credential they send, or their address when they send none. */
const callerKey = (req: IncomingMessage) => {
  const credential = req.headers.authorization;
  return credential ? `credential:${createHash('sha256').update(credential).digest('hex')}` : `address:${req.socket.remoteAddress ?? 'unknown'}`;
};

export function createHandler(
  store: SharedStore,
  { log = (line: string) => console.log(line), digests = { llm: null, model: 'claude-sonnet-5-5', defaultCapUsd: 10 }, rateLimit = null, telemetryLimit = null, now = () => new Date() }: HandlerOptions = {},
) {
  /** The token's identity, required to match the repo being read. */
  /** Whoever the request is: a token, or a dashboard session made from one. */
  const identify = (req: IncomingMessage) => (sessionId(req) ? store.authenticateSession(sessionId(req)) : store.authenticate(bearer(req)));
  const reader = async (req: IncomingMessage, repoId: string) => {
    const identity = await identify(req);
    if (!identity) throw new HttpError(401, 'unknown or revoked token');
    if (identity.repoId !== repoId) throw new HttpError(403, 'this token is for a different repo');
    return identity;
  };
  /** Per-session summaries carry developer identity: developer tokens only (DECISIONS.md D51). */
  const developer = async (req: IncomingMessage, repoId: string) => {
    const identity = await reader(req, repoId);
    if (identity.role !== 'developer') throw new HttpError(403, READER_REFUSAL);
    return identity;
  };
  /** The audit log (D100): who did what to which item, after it happened. Never content, never a token. */
  const audit = (who: Identity, action: AuditAction, target: string | null = null, detail: string | null = null) =>
    store.recordAudit({ repoId: who.repoId, at: new Date().toISOString(), actorId: who.developerId, actorName: who.developerName, actorRole: who.role, action, target, detail });

  const route = async (req: IncomingMessage, url: URL): Promise<[number, unknown]> => {
    const methods: Record<string, string[]> = {
      '/healthz': ['GET'],
      '/v1/summaries': ['GET', 'POST'],
      '/v1/team-report': ['GET'],
      '/v1/ticket-links': ['POST', 'DELETE'],
      '/v1/retractions': ['POST'],
      '/v1/context-items': ['GET'],
      '/v1/context-retirements': ['POST'],
      '/v1/data-deletions': ['POST'],
      '/v1/sprints': ['GET'],
      '/v1/ticket-titles': ['PUT'],
      '/v1/tickets': ['GET'],
      '/v1/reports': ['POST'],
      '/v1/reports/estimate': ['GET'],
      '/v1/sessions': ['POST', 'DELETE'],
      '/v1/whoami': ['GET'],
      '/v1/digests': ['GET'],
      '/v1/logs': ['POST'],
      '/v1/cost': ['GET'],
      '/v1/cost/forecast': ['GET'],
      '/v1/team-log': ['GET'],
      '/v1/cost/commits': ['POST'],
      '/v1/cost/flags': ['POST'],
      '/v1/cost/flag-replies': ['POST'],
      '/v1/cost/flag-resolutions': ['POST'],
    };
    const digestId = /^\/v1\/digests\/([^/]+)$/.exec(url.pathname)?.[1];
    const allowed = digestId ? ['GET'] : methods[url.pathname];
    if (!allowed) throw new HttpError(404, 'not found');
    if (!allowed.includes(req.method ?? '')) throw new HttpError(405, `use ${allowed.join(' or ')}`);
    if (url.pathname === '/healthz') return [200, { ok: true }];

    // Dashboard sessions (D91): a token is exchanged once for a short-lived session, which logout ends.
    if (url.pathname === '/v1/sessions') {
      if (req.method === 'DELETE') return [200, { ended: await store.endSession(sessionId(req)) }];
      const body = (await readJson(req)) as Record<string, unknown> | null;
      if (typeof body?.token !== 'string' || !body.token) throw new HttpError(400, 'token is required');
      const started = await store.startSession(body.token);
      if (!started) throw new HttpError(401, 'unknown or revoked token');
      await audit(started.identity, 'session.started');
      return [201, started];
    }
    if (url.pathname === '/v1/whoami') {
      const identity = await identify(req);
      if (!identity) throw new HttpError(401, 'unknown or revoked token');
      return [200, { ...identity, costAccess: await costAccess(store, identity) }];
    }
    if (url.pathname === '/v1/reports/estimate') {
      const repoId = url.searchParams.get('repoId');
      if (!repoId) throw new HttpError(400, 'repoId is required');
      await reader(req, repoId);
      return [200, await reportEstimate({ ...digests, store }, repoId, periodFrom((name) => url.searchParams.get(name) ?? undefined))];
    }

    // Digests and reports carry no developer identity: readers may use these (DECISIONS.md D51, D53).
    if (url.pathname === '/v1/reports') {
      const body = (await readJson(req)) as Record<string, unknown> | null;
      const repoId = body?.repoId;
      if (typeof repoId !== 'string' || !repoId) throw new HttpError(400, 'repoId is required');
      const identity = await reader(req, repoId);
      const result = await onDemandReport({ ...digests, store }, repoId, periodFrom((name) => body?.[name]));
      if (result.status === 'ok' && !result.cached) await audit(identity, 'report.written', result.digest.id, result.digest.periodLabel);
      return result.status === 'ok' ? [200, result] : [REPORT_STATUS[result.status], result];
    }
    if (url.pathname === '/v1/digests' || digestId) {
      const repoId = url.searchParams.get('repoId');
      if (!repoId) throw new HttpError(400, 'repoId is required');
      const identity = await reader(req, repoId);
      // Previews are for developers only (DECISIONS.md D54).
      const statuses = identity.role === 'developer' ? undefined : (['ready', 'sent'] as const);
      if (!digestId) return [200, { digests: (await store.digests(repoId, statuses ? { statuses: [...statuses] } : {})).map(listed) }];
      const digest = await store.getDigest(repoId, decodeURIComponent(digestId));
      if (!digest || (statuses && !statuses.includes(digest.status as 'ready'))) throw new HttpError(404, 'no such digest');
      await audit(identity, 'digest.viewed', digest.id, digest.periodLabel);
      return [200, { digest }];
    }

    // AI cost tracking (D106, D107). Agents send OTLP logs here with a telemetry token, which can do nothing else.
    if (url.pathname === '/v1/logs') {
      if (!(await isIngestToken(store, bearer(req)))) throw new HttpError(401, 'unknown or revoked telemetry token');
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? '') || req.headers['content-encoding']) throw new HttpError(415, 'send uncompressed OTLP as JSON (http/json)');
      const result = await ingestUsage(store, await readJson(req, MAX_TELEMETRY_BYTES), new Date());
      if (result.status === 'invalid') throw new HttpError(400, 'not an OTLP log batch');
      return [200, {}];
    }
    if (url.pathname === '/v1/cost') {
      const repoId = url.searchParams.get('repoId');
      if (!repoId) throw new HttpError(400, 'repoId is required');
      const identity = await reader(req, repoId);
      const period = periodFrom((name) => url.searchParams.get(name) ?? undefined);
      const range = 'sprint' in period ? (await store.sprints(repoId)).find((s) => s.name === period.sprint) : period;
      if (!range) throw new HttpError(400, 'no such sprint');
      const { from, to } = range;
      const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
      if (days <= 0 || days > MAX_COST_DAYS) throw new HttpError(400, `to must be after from, by at most ${MAX_COST_DAYS} days`);
      const result = await costReport(store, identity, { from, to });
      if (result.status !== 'ok') throw result.status === 'off' ? new HttpError(404, 'cost tracking is off for this repo') : new HttpError(403, 'cost access to this repo has not been granted');
      if (result.report.scope === 'all') await audit(identity, 'cost.viewed', null, `${from.slice(0, 10)} up to ${to.slice(0, 10)}`);
      return [200, result.report];
    }
    // The team log (D112, D113): every approved session in full, as Markdown. Developers only, like summaries (D51).
    if (url.pathname === '/v1/team-log') {
      const p = url.searchParams;
      const repoId = p.get('repoId');
      if (!repoId) throw new HttpError(400, 'repoId is required');
      await developer(req, repoId);
      const order = p.get('order') ?? 'newest';
      if (order !== 'newest' && order !== 'ticket') throw new HttpError(400, 'order must be newest or ticket');
      const maxWords = p.get('maxWords');
      if (maxWords !== null && !/^[1-9]\d{0,6}$/.test(maxWords)) throw new HttpError(400, 'maxWords must be a whole number from 1');
      const markdown = await teamLog(store, repoId, {
        order,
        ...(maxWords ? { maxWords: Number(maxWords) } : {}),
        ...Object.fromEntries((['path', 'ticket', 'developer'] as const).flatMap((k) => (p.get(k) ? [[k, p.get(k)!]] : []))),
        ...(dateParam(p, 'since', false) ? { since: dateParam(p, 'since', false) } : {}),
        ...(dateParam(p, 'until', false) ? { until: dateParam(p, 'until', false) } : {}),
      });
      const etag = `"${createHash('sha256').update(markdown).digest('hex').slice(0, 32)}"`;
      if (req.headers['if-none-match'] === etag) return [304, new Text('', { etag })];
      return [200, new Text(markdown, { 'content-type': 'text/markdown; charset=utf-8', etag })];
    }
    // The repo forecast (D110): a total and a range, with no developer in it. Readers with cost access only.
    if (url.pathname === '/v1/cost/forecast') {
      const repoId = url.searchParams.get('repoId');
      if (!repoId) throw new HttpError(400, 'repoId is required');
      const result = await repoForecast(store, await reader(req, repoId), now());
      if (result.status === 'off') throw new HttpError(404, 'cost tracking is off for this repo');
      if (result.status === 'none') throw new HttpError(403, 'the forecast is for people with cost access to this repo');
      return [200, result];
    }
    if (url.pathname.startsWith('/v1/cost/')) {
      const body = (await readJson(req)) as Record<string, unknown> | null;
      const repoId = body?.repoId;
      if (typeof repoId !== 'string' || !repoId) throw new HttpError(400, 'repoId is required');
      if (url.pathname === '/v1/cost/commits') {
        const result = await recordCommit(store, await developer(req, repoId), body!, new Date());
        return [COMMIT_STATUS[result.status], result];
      }
      const identity = await reader(req, repoId);
      if (url.pathname === '/v1/cost/flags') {
        const result = await flagSession(store, identity, body!, new Date());
        if (result.status === 'ok') await audit(identity, 'cost.flagged', `${result.flag.agent}/${result.flag.sessionId}`, result.flag.developerId);
        return [FLAG_STATUS[result.status], result];
      }
      const id = typeof body?.id === 'string' ? body.id : '';
      const replying = url.pathname === '/v1/cost/flag-replies';
      const result = replying ? await replyToFlag(store, identity, id, body?.text, new Date()) : await settleFlag(store, identity, id, new Date());
      const flag = result.status === 'ok' ? (await store.flags(repoId)).find((f) => f.id === id) : undefined;
      if (flag) await audit(identity, replying ? 'cost.replied' : 'cost.resolved', `${flag.agent}/${flag.sessionId}`);
      return [FLAG_STATUS[result.status], result];
    }

    if (url.pathname === '/v1/ticket-titles') {
      const body = (await readJson(req)) as Record<string, unknown> | null;
      const repoId = body?.repoId;
      if (typeof repoId !== 'string' || !repoId) throw new HttpError(400, 'repoId is required');
      const result = await store.setTicketTitle(await developer(req, repoId), body?.ticket as string, body?.title as string);
      return [result.status === 'saved' ? 200 : 422, result];
    }
    if (url.pathname === '/v1/sprints') {
      const repoId = url.searchParams.get('repoId');
      if (!repoId) throw new HttpError(400, 'repoId is required');
      await reader(req, repoId);
      return [200, { sprints: await store.sprints(repoId) }];
    }
    // Context items are for developers and their agents, not readers (DECISIONS.md D77).
    if (url.pathname === '/v1/context-items') {
      const repoId = url.searchParams.get('repoId');
      if (!repoId) throw new HttpError(400, 'repoId is required');
      await developer(req, repoId);
      return [200, { items: await store.contextItems(repoId) }];
    }
    if (url.pathname === '/v1/context-retirements') {
      const body = (await readJson(req)) as Record<string, unknown> | null;
      const repoId = body?.repoId;
      if (typeof repoId !== 'string' || !repoId) throw new HttpError(400, 'repoId is required');
      if (typeof body?.id !== 'string' || !body.id) throw new HttpError(400, 'id is required');
      const identity = await developer(req, repoId);
      const result = await store.retireContextItem(identity, body.id);
      if (result.status === 'retired') await audit(identity, 'context.retired', body.id);
      return [result.status === 'not-found' ? 404 : 200, result];
    }
    // Delete my data (D98): the caller's own summaries and what came only from them, in the caller's repo.
    if (url.pathname === '/v1/data-deletions') {
      const body = (await readJson(req)) as Record<string, unknown> | null;
      const repoId = body?.repoId;
      if (typeof repoId !== 'string' || !repoId) throw new HttpError(400, 'repoId is required');
      const identity = await developer(req, repoId);
      const result = await store.deleteDeveloperData(identity);
      await audit(identity, 'data.deleted', identity.developerId, count(result.summaries, 'summary', 'summaries'));
      return [200, { status: 'deleted', ...result }];
    }
    if (url.pathname === '/v1/retractions') {
      const { repoId, ref } = linkTarget(await readJson(req));
      const identity = await developer(req, repoId);
      const result = await store.retract(identity, ref);
      if (result.status === 'retracted') await audit(identity, 'summary.retracted', `${ref.agent}/${ref.sessionId}`);
      return [RETRACT_STATUS[result.status], result];
    }

    if (url.pathname === '/v1/ticket-links') {
      const { repoId, ref, ticket } = linkTarget(await readJson(req));
      const identity = await developer(req, repoId);
      if (req.method === 'DELETE' && typeof ticket !== 'string') throw new HttpError(400, 'ticket is required');
      const result = req.method === 'POST' ? await store.addTicketLink(identity, ref, ticket as string) : await store.removeTicketLink(identity, ref, ticket as string);
      return [LINK_STATUS[result.status], result];
    }

    if (req.method === 'POST') {
      const body = await readJson(req);
      const repoId = (body as { repoId?: unknown })?.repoId;
      if (typeof repoId !== 'string' || !repoId) throw new HttpError(400, 'repoId is required');
      const result = await receivePush(store, bearer(req), repoId, (body as { payload?: unknown }).payload);
      if (result.status === 'created') {
        const { developerId, developerName, summary } = result.stored;
        await audit({ repoId, developerId, developerName, role: 'developer' }, 'summary.pushed', `${summary.agent}/${summary.sessionId}`);
      }
      const response = result.status === 'created' || result.status === 'unchanged' ? { status: result.status, pushedAt: result.stored.pushedAt } : result;
      return [PUSH_STATUS[result.status], response];
    }

    const params = url.searchParams;
    const repoId = params.get('repoId');
    if (!repoId) throw new HttpError(400, 'repoId is required');
    await developer(req, repoId);
    if (url.pathname === '/v1/tickets') {
      const sprint = params.get('sprint');
      const [from, to] = [dateParam(params, 'from', false), dateParam(params, 'to', false)];
      if (sprint !== null ? from !== undefined || to !== undefined : from === undefined || to === undefined) throw new HttpError(400, 'pass from and to, or sprint');
      return [200, await ticketReport(store, repoId, sprint !== null ? { sprint } : { from: from!, to: to! })];
    }
    if (url.pathname === '/v1/team-report') {
      return [200, await store.teamReport({ repoId, from: dateParam(params, 'from', true)!, to: dateParam(params, 'to', true)! })];
    }
    const query = {
      repoId,
      ...(params.get('branch') !== null ? { branch: params.get('branch')! } : {}),
      ...(params.get('ticket') !== null ? { ticket: params.get('ticket')! } : {}),
      ...(params.get('developerId') !== null ? { developerId: params.get('developerId')! } : {}),
      ...(dateParam(params, 'from', false) ? { from: dateParam(params, 'from', false)! } : {}),
      ...(dateParam(params, 'to', false) ? { to: dateParam(params, 'to', false)! } : {}),
    };
    return [200, { summaries: await store.list(query) }];
  };

  return async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://digest.local');
    let status: number;
    let body: unknown;
    let failure: string | null = null;
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    // D101: counted before anything else runs, per token or session (hashed, so no credential is kept), else per address.
    const limiter = url.pathname === '/healthz' ? null : url.pathname === '/v1/logs' ? telemetryLimit : rateLimit;
    const take = limiter ? limiter.take(callerKey(req)) : ({ ok: true } as const);
    if (!take.ok) {
      status = 429;
      body = { error: `too many requests; try again in ${take.retryAfterSeconds} seconds` };
      headers['retry-after'] = String(take.retryAfterSeconds);
      req.resume();
    } else {
      try {
        [status, body] = await route(req, url);
      } catch (err) {
        status = err instanceof HttpError ? err.status : 500;
        body = { error: err instanceof HttpError ? err.message : 'internal error' };
        if (status === 413) req.resume();
        // The caller sees only "internal error"; whoever runs the server sees why. No request content is logged.
        if (status === 500) failure = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      }
    }
    if (body instanceof Text) {
      res.writeHead(status, body.headers);
      res.end(body.body);
    } else {
      res.writeHead(status, headers);
      res.end(JSON.stringify(body));
    }
    log(`${req.method} ${url.pathname} ${status}${failure ? `: ${failure}` : ''}`);
  };
}
