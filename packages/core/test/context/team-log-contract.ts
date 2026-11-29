import { beforeEach, describe, expect, it } from 'vitest';
import { teamLog } from '../../src/context/team-log.js';
import type { ContextStore } from '../../src/context/store.js';
import type { SharedStore } from '../../src/shared/tickets.js';
import { contextItem } from '../shared/context-contract.js';
import { payloadFor } from '../shared/store-contract.js';

// The team log on every store (Phase 14, D112, D113): it is built from what the store returns, so the dates, ticket
// titles and notes must come out the same from Postgres as from memory, and delete-my-data (D98) and retention (D99)
// must take sessions out of it.

const REPO = 'github.com/acme/webapp';
const alice = { repoId: REPO, developerId: 'alice', developerName: 'Alice' };
const bob = { repoId: REPO, developerId: 'bob', developerName: 'Bob' };
const none = { added: [], merged: [], superseded: [] };

const lockout = payloadFor({
  sessionId: 'a0000001-0000-4000-8000-000000000001', startedAt: '2026-03-10T09:00:00.000Z', endedAt: '2026-03-10T11:30:00.000Z',
  branch: 'feature/PROJ-2-lockout', ticketRefs: ['PROJ-2'], ticketSources: { 'PROJ-2': 'branch' }, goal: 'Lock accounts after repeated failed logins.',
  decisions: [{ decision: 'Count failures per account.', reason: 'Offices share one address.' }], filesTouched: ['src/auth/lockout.ts'],
});
const docs = payloadFor({
  sessionId: 'b0000002-0000-4000-8000-000000000002', startedAt: '2026-03-12T23:00:00.000Z', endedAt: '2026-03-13T01:15:00.000Z',
  branch: 'docs/api', ticketRefs: [], ticketSources: {}, goal: 'Document the public API.', decisions: [], filesTouched: ['docs/api.md'],
});

export function teamLogContract(name: string, make: () => Promise<SharedStore & ContextStore> | (SharedStore & ContextStore)) {
  describe(`${name}: team log`, () => {
    let store: SharedStore & ContextStore;
    beforeEach(async () => {
      store = await make();
      await store.push(alice, lockout);
      await store.push(bob, docs);
      await store.addTicketLink(bob, { agent: 'claude-code', sessionId: docs.sessionId }, 'PROJ-9');
      await store.setTicketTitle(alice, 'PROJ-2', 'Account lockout');
      await store.applyContextChanges(REPO, { ...none, added: [contextItem({ repoId: REPO, sources: [`claude-code/${lockout.sessionId}`] })] });
    });

    it('lays out times, tickets with titles, and notes as it does from memory', async () => {
      const text = await teamLog(store, REPO);
      expect(text).toContain('2 sessions from 2 developers.');
      expect(text).toContain('### 2026-03-12 · Bob · claude-code · b0000002\n\n- Time: 2026-03-12 23:00 to 2026-03-13 01:15 UTC\n- Branch: docs/api\n- Tickets: PROJ-9\n');
      expect(text).toContain('- Time: 2026-03-10 09:00 to 11:30 UTC\n- Branch: feature/PROJ-2-lockout\n- Tickets: PROJ-2 (Account lockout)\n');
      expect(text).toContain('- Pitfall, 2026-03-10 (a0000001): Counting failed logins in memory was tried and dropped.');
      expect(text.indexOf('Bob')).toBeLessThan(text.indexOf('Alice'));
    });

    it('drops a developer’s sessions, and notes only they were the source of, once they delete their data', async () => {
      await store.deleteDeveloperData(alice);
      const text = await teamLog(store, REPO);
      expect(text).toContain('1 session from 1 developer.');
      expect(text).not.toContain('Lock accounts');
      expect(text).not.toContain('Counting failed logins');
      expect(text).toContain('Document the public API.');
    });

    it('drops sessions that aged out under the repo’s retention', async () => {
      await store.purgeSummariesBefore(REPO, '2026-03-11T00:00:00.000Z');
      const text = await teamLog(store, REPO);
      expect(text).toContain('1 session from 1 developer.');
      expect(text).not.toContain('Lock accounts');
    });
  });
}
