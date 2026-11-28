import { describe, expect, it } from 'vitest';
import { httpPushTarget } from '../../src/shared/http-target.js';
import { contextItem } from './context-contract.js';
import { payloadFor } from './store-contract.js';

const TOKEN = 'dgt_test_token_value_0123456789';
type Call = { url: string; init: RequestInit };

function stub(status: number, body: unknown) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { calls, target: httpPushTarget('https://digest.example.com/', TOKEN, fetchImpl) };
}

describe('httpPushTarget', () => {
  it('POSTs the repo id and payload with the token as a bearer header only', async () => {
    const { calls, target } = stub(201, { status: 'created', pushedAt: '2026-10-29T12:00:00.000Z' });
    expect(await target.push('github.com/acme/webapp', payloadFor())).toEqual({ status: 'created' });
    expect(calls[0]!.url).toBe('https://digest.example.com/v1/summaries');
    expect(calls[0]!.init.method).toBe('POST');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ repoId: 'github.com/acme/webapp', payload: payloadFor() });
    expect(String(calls[0]!.init.body)).not.toContain(TOKEN);
  });

  it.each([
    [200, { status: 'unchanged' }, { status: 'unchanged' }],
    [409, { status: 'conflict', reason: 'immutable' }, { status: 'conflict', reason: 'immutable' }],
    [422, { status: 'rejected', errors: ['goal: x'] }, { status: 'rejected', errors: ['goal: x'] }],
    [401, { status: 'unauthorized', reason: 'unknown or revoked token' }, { status: 'unauthorized', reason: 'unknown or revoked token' }],
    [403, { error: 'this token is for a different repo' }, { status: 'forbidden', reason: 'this token is for a different repo' }],
  ])('maps HTTP %i to a push outcome', async (status, body, expected) => {
    expect(await stub(status, body).target.push('github.com/acme/webapp', payloadFor())).toEqual(expected);
  });

  it('throws a clear error for other answers and unreachable servers, never including the token', async () => {
    await expect(stub(500, { error: 'internal error' }).target.push('r/x', payloadFor())).rejects.toThrow(/answered 500: internal error/);
    const down = httpPushTarget('http://127.0.0.1:9', TOKEN, (async () => {
      throw new TypeError('fetch failed');
    }) as typeof fetch);
    const error = await down.push('r/x', payloadFor()).catch((e: Error) => e);
    expect(String(error)).toMatch(/could not reach the shared store at http:\/\/127.0.0.1:9/);
    expect(String(error)).not.toContain(TOKEN);
  });

  describe('ticket links and the tickets view (DECISIONS.md D45, D46)', () => {
    const ref = { agent: 'claude-code', sessionId: 'c1a5e001' } as const;

    it('sends link changes in the body of POST and DELETE /v1/ticket-links', async () => {
      const { calls, target } = stub(201, { status: 'created' });
      expect(await target.link('github.com/acme/webapp', ref, 'OPS-7')).toEqual({ status: 'created' });
      expect(calls[0]!.url).toBe('https://digest.example.com/v1/ticket-links');
      expect(calls[0]!.init.method).toBe('POST');
      expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ repoId: 'github.com/acme/webapp', agent: 'claude-code', sessionId: 'c1a5e001', ticket: 'OPS-7' });
      const del = stub(409, { status: 'in-summary', reason: 'part of the summary' });
      expect(await del.target.unlink('github.com/acme/webapp', ref, 'PROJ-142')).toEqual({ status: 'in-summary', reason: 'part of the summary' });
      expect(del.calls[0]!.init.method).toBe('DELETE');
    });

    it.each([
      [401, { error: 'unknown or revoked token' }, { status: 'unauthorized', reason: 'unknown or revoked token' }],
      [403, { error: 'this token is for a different repo' }, { status: 'forbidden', reason: 'this token is for a different repo' }],
      [404, { status: 'not-found', reason: 'no pushed summary' }, { status: 'not-found', reason: 'no pushed summary' }],
    ])('maps HTTP %i on a link change', async (status, body, expected) => {
      expect(await stub(status, body).target.link('r/x', ref, 'OPS-7')).toEqual(expected);
    });

    it('reads GET /v1/tickets by date range or by sprint', async () => {
      const report = { repoId: 'github.com/acme/webapp', summaryCount: 0, developerCount: 0, sprints: [] };
      const { calls, target } = stub(200, report);
      expect(await target.tickets('github.com/acme/webapp', { from: '2026-03-01T00:00:00.000Z', to: '2026-04-01T00:00:00.000Z' })).toEqual({ status: 'ok', report });
      expect(calls[0]!.url).toBe('https://digest.example.com/v1/tickets?repoId=github.com%2Facme%2Fwebapp&from=2026-03-01T00%3A00%3A00.000Z&to=2026-04-01T00%3A00%3A00.000Z');
      await target.tickets('github.com/acme/webapp', { sprint: 'Sprint 1' });
      expect(calls[1]!.url).toBe('https://digest.example.com/v1/tickets?repoId=github.com%2Facme%2Fwebapp&sprint=Sprint+1');
      expect(await stub(403, { error: 'this token is for a different repo' }).target.tickets('r/x', { sprint: 'S' })).toEqual({ status: 'forbidden', reason: 'this token is for a different repo' });
      await expect(stub(400, { error: 'pass from and to, or sprint' }).target.tickets('r/x', { sprint: 'S' })).rejects.toThrow(/answered 400: pass from and to, or sprint/);
    });
  });

  it.each([
    [200, { status: 'retracted', retractedAt: '2026-10-30T12:00:00.000Z' }, { status: 'retracted', retractedAt: '2026-10-30T12:00:00.000Z' }],
    [200, { status: 'already', retractedAt: '2026-10-30T12:00:00.000Z' }, { status: 'already', retractedAt: '2026-10-30T12:00:00.000Z' }],
    [403, { status: 'forbidden', reason: 'only the developer who pushed a summary can retract it' }, { status: 'forbidden', reason: 'only the developer who pushed a summary can retract it' }],
    [404, { status: 'not-found', reason: 'no pushed summary' }, { status: 'not-found', reason: 'no pushed summary' }],
    [401, { error: 'unknown or revoked token' }, { status: 'unauthorized', reason: 'unknown or revoked token' }],
  ])('maps HTTP %i on a retraction (DECISIONS.md D60)', async (status, body, expected) => {
    const { calls, target } = stub(status, body);
    expect(await target.retract('github.com/acme/webapp', { agent: 'claude-code', sessionId: 'c1a5e001' })).toEqual(expected);
    expect(calls[0]!.url).toBe('https://digest.example.com/v1/retractions');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ repoId: 'github.com/acme/webapp', agent: 'claude-code', sessionId: 'c1a5e001' });
  });

  it.each([
    [200, { items: [contextItem()] }, { status: 'ok', items: [contextItem()] }],
    [403, { error: 'reader tokens can read digests and reports only' }, { status: 'forbidden', reason: 'reader tokens can read digests and reports only' }],
  ])('maps HTTP %i on reading context items (DECISIONS.md D77)', async (status, body, expected) => {
    const { calls, target } = stub(status, body);
    expect(await target.contextItems('github.com/acme/webapp')).toEqual(expected);
    expect(calls[0]!.url).toBe('https://digest.example.com/v1/context-items?repoId=github.com%2Facme%2Fwebapp');
  });

  it.each([
    [200, { status: 'retired', retiredAt: '2026-10-31T12:00:00.000Z' }, { status: 'retired', retiredAt: '2026-10-31T12:00:00.000Z' }],
    [200, { status: 'already', retiredAt: '2026-10-31T12:00:00.000Z' }, { status: 'already', retiredAt: '2026-10-31T12:00:00.000Z' }],
    [404, { status: 'not-found' }, { status: 'not-found' }],
    [401, { error: 'unknown or revoked token' }, { status: 'unauthorized', reason: 'unknown or revoked token' }],
  ])('maps HTTP %i on retiring a context item (DECISIONS.md D77)', async (status, body, expected) => {
    const { calls, target } = stub(status, body);
    expect(await target.retireContextItem('github.com/acme/webapp', 'ctx-0000000a')).toEqual(expected);
    expect(calls[0]!.url).toBe('https://digest.example.com/v1/context-retirements');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ repoId: 'github.com/acme/webapp', id: 'ctx-0000000a' });
  });

  const counts = { summaries: 2, ticketLinks: 1, contextItemsDeleted: 1, contextItemsEdited: 0, digestsWithdrawn: 1, digestsDeleted: 0 };
  it.each([
    [200, { status: 'deleted', ...counts }, { status: 'deleted', ...counts }],
    [403, { error: 'reader tokens can read digests and reports only' }, { status: 'forbidden', reason: 'reader tokens can read digests and reports only' }],
    [401, { error: 'unknown or revoked token' }, { status: 'unauthorized', reason: 'unknown or revoked token' }],
  ])('maps HTTP %i on deleting my data (D98)', async (status, body, expected) => {
    const { calls, target } = stub(status, body);
    expect(await target.deleteMyData('github.com/acme/webapp')).toEqual(expected);
    expect(calls[0]!.url).toBe('https://digest.example.com/v1/data-deletions');
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ repoId: 'github.com/acme/webapp' });
  });

  it.each([
    [200, { repoId: 'r', sessions: [] }, { status: 'ok', report: { repoId: 'r', sessions: [] } }],
    [404, { error: 'cost tracking is off for this repo' }, { status: 'off' }],
    [400, { error: 'no such sprint' }, { status: 'invalid', reason: 'no such sprint' }],
    [403, { error: 'this token is for a different repo' }, { status: 'forbidden', reason: 'this token is for a different repo' }],
  ])('maps HTTP %i on reading cost (D107)', async (status, body, expected) => {
    const { calls, target } = stub(status, body);
    expect(await target.cost('github.com/acme/webapp', { sprint: 'S 1' })).toEqual(expected);
    expect(calls[0]!.url).toBe('https://digest.example.com/v1/cost?repoId=github.com%2Facme%2Fwebapp&sprint=S+1');
  });

  it.each([
    [201, { status: 'recorded' }, { status: 'recorded' }],
    [404, { status: 'off' }, { status: 'off' }],
    [422, { status: 'invalid', reason: 'sha must be a full commit hash' }, { status: 'invalid', reason: 'sha must be a full commit hash' }],
    [401, { error: 'unknown or revoked token' }, { status: 'unauthorized', reason: 'unknown or revoked token' }],
  ])('maps HTTP %i on reporting a commit (D107)', async (status, body, expected) => {
    const { calls, target } = stub(status, body);
    const commit = { agent: 'claude-code' as const, sessionId: 's1', sha: 'a'.repeat(40) };
    expect(await target.recordCommit('github.com/acme/webapp', commit)).toEqual(expected);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ repoId: 'github.com/acme/webapp', ...commit });
  });

  it('gets the team log as Markdown with its options as query parameters, and maps refusals (D113)', async () => {
    const calls: string[] = [];
    const answer = (status: number, body: string, type: string) =>
      httpPushTarget('https://digest.example.com/', TOKEN, (async (url: string) => (calls.push(url), new Response(body, { status, headers: { 'content-type': type } }))) as typeof fetch);
    expect(await answer(200, '# Team log\n', 'text/markdown').teamLog('github.com/acme/webapp', { ticket: 'PROJ-1', maxWords: 500 })).toEqual({ status: 'ok', markdown: '# Team log\n' });
    expect(calls[0]).toBe('https://digest.example.com/v1/team-log?repoId=github.com%2Facme%2Fwebapp&ticket=PROJ-1&maxWords=500');
    expect(await answer(400, '{"error":"order must be newest or ticket"}', 'application/json').teamLog('r', {})).toEqual({ status: 'invalid', reason: 'order must be newest or ticket' });
    expect(await answer(403, '{"error":"reader tokens can read digests and reports only"}', 'application/json').teamLog('r', {})).toEqual({ status: 'forbidden', reason: 'reader tokens can read digests and reports only' });
  });
});
