import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InMemorySummaryStore, localPushTarget, type PushTarget } from '@digest/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { contextItem } from '../../core/test/shared/context-contract.js';
import { payloadFor } from '../../core/test/shared/store-contract.js';
import { runCli, type CliIo } from '../src/cli.js';

// sprintdigest mcp (Phase 14.5, D112, D113): a local, read-only MCP server over stdio for a developer's agent.

const REPO_ID = 'github.com/acme/webapp';
const alice = { repoId: REPO_ID, developerId: 'alice', developerName: 'Alice' };

let store: InMemorySummaryStore;
let pushTarget: PushTarget;
let repo: string;
beforeEach(async () => {
  store = new InMemorySummaryStore();
  await store.push(alice, payloadFor({ sessionId: 's1', ticketRefs: ['PROJ-1'], ticketSources: {}, goal: 'Lock accounts after failed logins.' }));
  await store.push(alice, payloadFor({ sessionId: 's2', ticketRefs: ['PROJ-2'], ticketSources: {}, goal: 'Document the API.' }));
  await store.applyContextChanges(REPO_ID, { added: [contextItem({ repoId: REPO_ID })], merged: [], superseded: [] });
  pushTarget = localPushTarget(store, (await store.issueToken(alice)).token);
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'digest-cli-mcp-')));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:Acme/WebApp.git'], { cwd: repo });
});

/** Runs the server over the given messages and returns each line it wrote, parsed. */
async function session(messages: (object | string)[], extra: Partial<CliIo> = {}) {
  const out: string[] = [];
  let stderr = '';
  const lines = async function* () {
    for (const m of messages) yield typeof m === 'string' ? m : JSON.stringify(m);
  };
  const exitCode = await runCli(['mcp', '--repo', repo], { stdout: (s) => void out.push(s), stderr: (s) => (stderr += s), homeDir: '/nonexistent-home', timeZone: 'UTC', env: {}, pushTarget, lines, ...extra });
  return { exitCode, stderr, replies: out.join('').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { id: number | null; result?: any; error?: { code: number; message: string } }) };
}
const call = (id: number, name: string, args: object = {}) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } };

describe('sprintdigest mcp', () => {
  it('starts, lists two read-only tools, and writes only protocol messages to stdout', async () => {
    const { exitCode, replies } = await session([init, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, { jsonrpc: '2.0', id: 3, method: 'ping' }]);
    expect(exitCode).toBe(0);
    expect(replies.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(replies[0]!.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'sprintdigest' } });
    const tools = replies[1]!.result.tools as { name: string; description: string; inputSchema: { type: string }; annotations: { readOnlyHint: boolean } }[];
    expect(tools.map((t) => t.name)).toEqual(['team_log', 'context_brief']);
    for (const t of tools) expect(t).toMatchObject({ inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } });
    expect(replies[2]!.result).toEqual({});
  });

  it('gives the team log, filtered, and within a default word limit', async () => {
    const { replies } = await session([init, call(2, 'team_log', { ticket: 'PROJ-2' }), call(3, 'team_log', { max_words: 40 })]);
    const text = (i: number) => replies[i]!.result.content[0].text as string;
    expect(text(1)).toContain('Only sessions on PROJ-2: 1 session from 1 developer.');
    expect(text(1)).toContain('Document the API.');
    expect(text(1)).not.toContain('Lock accounts');
    expect(text(2)).toContain('left out to keep within 40 words');
  });

  it('gives the short brief for a path or ticket', async () => {
    const { replies } = await session([init, call(2, 'context_brief', { target: 'src/auth' })]);
    expect(replies[1]!.result.content[0].text).toContain('Pitfall, 2026-03-10');
  });

  it('reports tool problems as tool errors, and protocol problems as protocol errors', async () => {
    const { replies } = await session([init, call(2, 'team_log', { order: 'random' }), call(3, 'push_summary'), { jsonrpc: '2.0', id: 4, method: 'resources/write' }, '{ nope']);
    expect(replies[1]!.result).toEqual({ isError: true, content: [{ type: 'text', text: '--order must be newest or ticket.' }] });
    expect(replies[2]!.result).toMatchObject({ isError: true, content: [{ text: 'No tool named push_summary. This server only reads: team_log and context_brief.' }] });
    expect(replies[3]).toMatchObject({ id: 4, error: { code: -32601 } });
    expect(replies[4]).toMatchObject({ id: null, error: { code: -32700 } });
  });

  it('falls back to the local copy offline, and says so', async () => {
    await runCli(['team-log', '--repo', repo], { stdout: () => {}, stderr: () => {}, homeDir: '/nonexistent-home', env: {}, pushTarget });
    pushTarget = { ...pushTarget, teamLog: () => Promise.reject(new Error('could not reach the shared store at https://digest.example.com.')) };
    const { replies } = await session([init, call(2, 'team_log', { ticket: 'PROJ-2' })]);
    const text = replies[1]!.result.content[0].text as string;
    expect(text).toMatch(/^The shared store is unreachable, so this is the whole log as last fetched; filters are not applied\.\n\n# Team log/);
    expect(text).toContain('Lock accounts');
  });

  it('answers every call with the reason when the repo has no shared store set up', async () => {
    pushTarget = undefined as unknown as PushTarget;
    const { replies, exitCode } = await session([init, call(2, 'team_log')]);
    expect(exitCode).toBe(0);
    expect(replies[1]!.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('no shared store is configured') }] });
  });
});
