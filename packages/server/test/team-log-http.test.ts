import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { InMemorySummaryStore, issueIngestToken } from '@digest/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { payloadFor } from '../../core/test/shared/store-contract.js';
import { createHandler } from '../src/http.js';

// GET /v1/team-log (Phase 14, D112, D113): the team log as Markdown, for developers only.

const REPO = 'github.com/acme/webapp';
const LOG = `/v1/team-log?repoId=${encodeURIComponent(REPO)}`;

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

let store: InMemorySummaryStore;
let base: string;
let tokens: Record<'alice' | 'pat' | 'ingest', string>;
beforeEach(async () => {
  store = new InMemorySummaryStore();
  server = createServer(createHandler(store, { log: () => {} }));
  await new Promise<void>((listening) => server!.listen(0, '127.0.0.1', listening));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const alice = { repoId: REPO, developerId: 'alice', developerName: 'Alice' };
  tokens = {
    alice: (await store.issueToken(alice)).token,
    pat: (await store.issueToken({ repoId: REPO, developerId: 'pat', developerName: 'Pat (PO)' }, 'reader')).token,
    ingest: (await issueIngestToken(store, 'laptops', new Date())).token,
  };
  await store.push(alice, payloadFor({ sessionId: 's1', ticketRefs: ['PROJ-1'], ticketSources: {} }));
  await store.push(alice, payloadFor({ sessionId: 's2', ticketRefs: ['PROJ-2'], ticketSources: {}, filesTouched: ['docs/api.md'] }));
});
const get = (path: string, token?: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

describe('GET /v1/team-log', () => {
  it('gives a developer the log as Markdown', async () => {
    const r = await get(LOG, tokens.alice);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    const text = await r.text();
    expect(text).toMatch(/^# Team log: github\.com\/acme\/webapp\n/);
    expect(text).toContain('2 sessions from 1 developer.');
  });

  it('applies the filters, the order and the word limit', async () => {
    expect(await (await get(`${LOG}&ticket=PROJ-2`, tokens.alice)).text()).toContain('Only sessions on PROJ-2: 1 session from 1 developer.');
    expect(await (await get(`${LOG}&path=docs&since=2026-01-01&until=2027-01-01&developer=alice`, tokens.alice)).text()).toContain('1 session from 1 developer.');
    expect(await (await get(`${LOG}&order=ticket`, tokens.alice)).text()).toContain('\n## PROJ-1\n');
    expect(await (await get(`${LOG}&maxWords=60`, tokens.alice)).text()).toContain('left out to keep within 60 words');
    for (const bad of ['order=random', 'maxWords=0', 'maxWords=lots', 'since=yesterday']) expect([bad, (await get(`${LOG}&${bad}`, tokens.alice)).status]).toEqual([bad, 400]);
  });

  it('answers 304 to a client that already has this version', async () => {
    const first = await get(LOG, tokens.alice);
    const etag = first.headers.get('etag')!;
    expect(etag).toMatch(/^"[0-9a-f]{16,}"$/);
    expect((await get(LOG, tokens.alice, { 'if-none-match': etag })).status).toBe(304);
    await store.push({ repoId: REPO, developerId: 'alice', developerName: 'Alice' }, payloadFor({ sessionId: 's3' }));
    expect((await get(LOG, tokens.alice, { 'if-none-match': etag })).status).toBe(200);
  });

  it('refuses readers, telemetry tokens, other repos and anyone without a token', async () => {
    expect((await get(LOG, tokens.pat)).status).toBe(403);
    expect((await get(LOG, tokens.ingest)).status).toBe(401);
    expect((await get(LOG)).status).toBe(401);
    expect((await get(`/v1/team-log?repoId=github.com%2Facme%2Fother`, tokens.alice)).status).toBe(403);
    expect((await get('/v1/team-log', tokens.alice)).status).toBe(400);
  });
});
