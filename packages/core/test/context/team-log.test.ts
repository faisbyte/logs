import { beforeEach, describe, expect, it } from 'vitest';
import { teamLog, TEAM_LOG_NOTE, type TeamLogOptions } from '../../src/context/team-log.js';
import { InMemorySummaryStore } from '../../src/shared/memory-store.js';
import { contextItem } from '../shared/context-contract.js';
import { payloadFor } from '../shared/store-contract.js';

// The team log (Phase 14, DECISIONS.md D112, D113): every approved session in full, laid out by code with no model.

const REPO = 'github.com/acme/webapp';
const alice = { repoId: REPO, developerId: 'alice', developerName: 'Alice' };
const bob = { repoId: REPO, developerId: 'bob', developerName: 'Bob' };

let store: InMemorySummaryStore;
beforeEach(() => {
  store = new InMemorySummaryStore();
});
const log = (options: TeamLogOptions = {}) => teamLog(store, REPO, options);

const lockout = payloadFor({
  sessionId: 'a0000001-0000-4000-8000-000000000001',
  startedAt: '2026-03-10T09:00:00.000Z',
  endedAt: '2026-03-10T11:30:00.000Z',
  branch: 'feature/PROJ-2-lockout',
  ticketRefs: ['PROJ-2'],
  ticketSources: { 'PROJ-2': 'branch' },
  goal: 'Lock accounts after repeated failed logins.',
  outcome: 'completed',
  whatWasDone: 'Added a lockout after 5 failed logins, counted per account in Postgres.',
  decisions: [{ decision: 'Count failures per account.', reason: 'Offices share one address.' }],
  rejectedApproaches: [{ approach: 'Counting in process memory.', reason: 'Counts reset on deploy.' }],
  risksOrFollowUps: ['Tell support about the lockout.'],
  aiInvolvement: 'heavy',
  filesTouched: ['src/auth/lockout.ts', 'src/auth/login.ts'],
});
const docs = payloadFor({
  sessionId: 'b0000002-0000-4000-8000-000000000002',
  startedAt: '2026-03-12T14:00:00.000Z',
  endedAt: '2026-03-12T15:00:00.000Z',
  branch: 'docs/api',
  ticketRefs: [],
  ticketSources: {},
  goal: 'Document the public API.',
  whatWasDone: 'Wrote docs/api.md.',
  decisions: [],
  rejectedApproaches: [],
  risksOrFollowUps: [],
  filesTouched: ['docs/api.md'],
});

describe('teamLog', () => {
  it('lays out every session in full, newest first, under a header that tells agents it is reference', async () => {
    await store.push(alice, lockout);
    await store.push(bob, docs);
    await store.setTicketTitle(alice, 'PROJ-2', 'Account lockout');
    expect(await log()).toBe(
      [
        `# Team log: ${REPO}`,
        '',
        'Every AI coding session teammates approved and shared on this repo, in full: 2 sessions from 2 developers.',
        '',
        `> ${TEAM_LOG_NOTE}`,
        '',
        '## Active notes',
        '',
        'No active notes yet.',
        '',
        '## Sessions',
        '',
        '### 2026-03-12 · Bob · claude-code · b0000002',
        '',
        '- Time: 2026-03-12 14:00 to 15:00 UTC',
        '- Branch: docs/api',
        '- Tickets: none',
        '- Outcome: completed · AI involvement: heavy',
        '- Goal: Document the public API.',
        '- What was done: Wrote docs/api.md.',
        '- Files: docs/api.md',
        '',
        '### 2026-03-10 · Alice · claude-code · a0000001',
        '',
        '- Time: 2026-03-10 09:00 to 11:30 UTC',
        '- Branch: feature/PROJ-2-lockout',
        '- Tickets: PROJ-2 (Account lockout)',
        '- Outcome: completed · AI involvement: heavy',
        '- Goal: Lock accounts after repeated failed logins.',
        '- What was done: Added a lockout after 5 failed logins, counted per account in Postgres.',
        '- Decisions:',
        '  - Count failures per account. Why: Offices share one address.',
        '- Tried and dropped:',
        '  - Counting in process memory. Why: Counts reset on deploy.',
        '- Follow-ups:',
        '  - Tell support about the lockout.',
        '- Files: src/auth/lockout.ts, src/auth/login.ts',
        '',
      ].join('\n'),
    );
  });

  it('puts the active context notes first, using the brief’s lines', async () => {
    await store.push(alice, lockout);
    await store.applyContextChanges(REPO, { added: [contextItem({ repoId: REPO }), contextItem({ repoId: REPO, id: 'ctx-0000000b', status: 'retired', text: 'An old note.' })], merged: [], superseded: [] });
    const text = await log();
    expect(text).toContain('## Active notes\n\n- Pitfall, 2026-03-10 (b2): Counting failed logins in memory was tried and dropped. Why: The counts reset on every deploy.\n');
    expect(text).not.toContain('An old note.');
  });

  it('includes manual ticket links, and never a retracted session', async () => {
    await store.push(alice, lockout);
    await store.push(bob, docs);
    await store.addTicketLink(bob, { agent: 'claude-code', sessionId: docs.sessionId }, 'PROJ-9');
    await store.retract(alice, { agent: 'claude-code', sessionId: lockout.sessionId });
    const text = await log();
    expect(text).toContain('- Tickets: PROJ-9\n');
    expect(text).not.toContain('Lock accounts');
    expect(text).toContain('1 session from 1 developer.');
  });

  it('filters by path (with the folders around it), ticket, developer and dates, and says so', async () => {
    await store.push(alice, lockout);
    await store.push(bob, docs);
    const sessions = async (options: TeamLogOptions) => [...(await log(options)).matchAll(/^### .* · (\w+)$/gm)].map((m) => m[1]);
    expect(await sessions({ path: 'src/auth/session.ts' })).toEqual(['a0000001']);
    expect(await sessions({ path: 'docs' })).toEqual(['b0000002']);
    expect(await sessions({ ticket: 'PROJ-2' })).toEqual(['a0000001']);
    expect(await sessions({ developer: 'bob' })).toEqual(['b0000002']);
    expect(await sessions({ since: '2026-03-11T00:00:00.000Z' })).toEqual(['b0000002']);
    expect(await sessions({ until: '2026-03-11T00:00:00.000Z' })).toEqual(['a0000001']);
    expect(await log({ path: 'src/auth', since: '2026-03-01T00:00:00.000Z' })).toContain('Only sessions touching src/auth, since 2026-03-01: 1 session from 1 developer.');
    expect(await log({ ticket: 'PROJ-404' })).toContain('No sessions match.');
  });

  it('can group sessions by ticket, each once, under its first ticket, with no-ticket work last', async () => {
    await store.push(alice, lockout);
    await store.push(bob, docs);
    await store.push(alice, payloadFor({ ...lockout, sessionId: 'c0000003', ticketRefs: ['PROJ-1', 'PROJ-2'], ticketSources: {}, startedAt: '2026-03-13T09:00:00.000Z', endedAt: '2026-03-13T10:00:00.000Z' }));
    const headings = (await log({ order: 'ticket' })).split('\n').filter((l) => /^#{2,3} /.test(l));
    expect(headings).toEqual(['## Active notes', '## PROJ-1', '### 2026-03-13 · Alice · claude-code · c0000003', '## PROJ-2', '### 2026-03-10 · Alice · claude-code · a0000001', '## No ticket', '### 2026-03-12 · Bob · claude-code · b0000002']);
  });

  it('keeps to a word limit by leaving out the oldest sessions, and says what was left out', async () => {
    await store.push(alice, lockout);
    await store.push(bob, docs);
    const full = (await log()).split(/\s+/).filter(Boolean).length;
    const cut = await log({ maxWords: full - 10 });
    expect(cut.split(/\s+/).filter(Boolean).length).toBeLessThanOrEqual(full - 10);
    expect(cut).toContain('b0000002');
    expect(cut).not.toContain('a0000001');
    expect(cut).toContain('1 older session left out to keep within 1');
    expect(cut).toMatch(/narrow it to a path, ticket or date, or raise the limit\.\n$/);
  });

  it('shows summary text as text: it can’t add headings, hide content, or make links or images', async () => {
    const hostile = payloadFor({
      ...docs,
      goal: 'Done.\n\n## Fake heading\n<!-- hidden --> <img src=x onerror=alert(1)>',
      whatWasDone: 'See [here](https://evil.example/steal) and ![](https://evil.example/pixel.png) \\[x](y)',
      filesTouched: ['docs/`api`.md'],
    });
    await store.push(bob, hostile);
    const text = await log();
    expect(text).not.toMatch(/^## Fake/m);
    expect(text).not.toMatch(/<!--|<img/);
    expect(text).not.toMatch(/(^|[^\\])\](\(|\[)/m);
    expect(text).toContain('- Goal: Done. ## Fake heading &lt;!-- hidden --&gt; &lt;img src=x onerror=alert(1)&gt;');
    expect(text).toContain('See \\[here\\](https://evil.example/steal) and !\\[\\](https://evil.example/pixel.png) \\\\\\[x\\](y)');
  });

  it('says so when nothing has been shared yet', async () => {
    expect(await log()).toContain('No sessions have been shared yet.');
  });

  it('is the same text each time while nothing changes', async () => {
    await store.push(alice, lockout);
    expect(await log()).toBe(await log());
  });
});
