import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { InMemorySummaryStore, localPushTarget, type PushTarget } from '@digest/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { payloadFor } from '../../core/test/shared/store-contract.js';
import { runCli, type CliIo } from '../src/cli.js';

// sprintdigest team-log (Phase 14, D112, D113): the team log, with a local copy for offline use.

const REPO_ID = 'github.com/acme/webapp';
const alice = { repoId: REPO_ID, developerId: 'alice', developerName: 'Alice' };

let store: InMemorySummaryStore;
let pushTarget: PushTarget;
let repo: string;
beforeEach(async () => {
  store = new InMemorySummaryStore();
  await store.push(alice, payloadFor({ sessionId: 's1', ticketRefs: ['PROJ-1'], ticketSources: {}, goal: 'Lock accounts after failed logins.' }));
  await store.push(alice, payloadFor({ sessionId: 's2', ticketRefs: ['PROJ-2'], ticketSources: {}, goal: 'Document the API.', filesTouched: ['docs/api.md'] }));
  pushTarget = localPushTarget(store, (await store.issueToken(alice)).token);
  repo = realpathSync(mkdtempSync(join(tmpdir(), 'digest-cli-team-log-')));
  execFileSync('git', ['init', '-q'], { cwd: repo });
  execFileSync('git', ['remote', 'add', 'origin', 'git@github.com:Acme/WebApp.git'], { cwd: repo });
});
async function run(argv: string[], extra: Partial<CliIo> = {}) {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli([...argv, '--repo', repo], { stdout: (s) => (stdout += s), stderr: (s) => (stderr += s), homeDir: '/nonexistent-home', timeZone: 'UTC', env: {}, pushTarget, ...extra });
  return { exitCode, stdout, stderr };
}
const copy = () => join(repo, '.digest', 'team-log.md');
const offline = (): PushTarget => ({ ...pushTarget, teamLog: () => Promise.reject(new Error('could not reach the shared store at https://digest.example.com.')) });

describe('sprintdigest team-log', () => {
  it('prints the whole log and keeps a copy in .digest/', async () => {
    const { exitCode, stdout } = await run(['team-log']);
    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/^# Team log: github\.com\/acme\/webapp\n/);
    expect(stdout).toContain('Lock accounts after failed logins.');
    expect(readFileSync(copy(), 'utf8')).toBe(stdout);
  });

  it('passes the filters, order and word limit to the server, and keeps the copy whole', async () => {
    await run(['team-log']);
    const { stdout } = await run(['team-log', '--ticket', 'PROJ-2', '--path', 'docs', '--developer', 'alice', '--since', '2026-01-01', '--until', '2027-01-01', '--order', 'ticket', '--max-words', '500']);
    expect(stdout).toContain('Only sessions touching docs, on PROJ-2, by alice, since 2026-01-01, before 2027-01-01: 1 session from 1 developer.');
    expect(stdout).toContain('\n## PROJ-2\n');
    expect(readFileSync(copy(), 'utf8')).toContain('Lock accounts after failed logins.');
  });

  it('explains bad options without asking the server', async () => {
    expect((await run(['team-log', '--order', 'random'])).stderr).toContain('--order must be newest or ticket');
    expect((await run(['team-log', '--max-words', 'lots'])).stderr).toContain('--max-words must be a whole number from 1');
    expect((await run(['team-log', '--since', 'yesterday'])).stderr).toContain('--since and --until must be dates such as 2026-03-01');
  });

  it('writes the log to a file inside the repo with --out', async () => {
    mkdirSync(join(repo, 'notes'));
    expect((await run(['team-log', '--out', 'notes/team.md'])).stdout).toBe('Wrote notes/team.md\n');
    expect(readFileSync(join(repo, 'notes', 'team.md'), 'utf8')).toContain('Document the API.');
    expect((await run(['team-log', '--out', '../outside.md'])).stderr).toContain('--out must be a path inside the repo');
  });

  it('falls back to the local copy when the server is unreachable, and says the filters were not applied', async () => {
    await run(['team-log']);
    const { exitCode, stdout, stderr } = await run(['team-log', '--ticket', 'PROJ-2'], { pushTarget: offline(), now: () => new Date('2026-04-01T00:00:00.000Z') });
    expect(exitCode).toBe(0);
    expect(stdout).toContain('Lock accounts after failed logins.');
    expect(stderr).toMatch(/the shared store is unreachable, so this is the whole log as fetched at .*; filters are not applied offline\./);
  });

  it('fails plainly offline with no copy, and passes on a refusal', async () => {
    expect(await run(['team-log'], { pushTarget: offline() })).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('No copy of the team log is kept here yet.') });
    expect(existsSync(copy())).toBe(false);
    const reader = localPushTarget(store, (await store.issueToken({ ...alice, developerId: 'pat', developerName: 'Pat' }, 'reader')).token);
    expect(await run(['team-log'], { pushTarget: reader })).toMatchObject({ exitCode: 1, stderr: expect.stringContaining('the store refused the token') });
  });
});
