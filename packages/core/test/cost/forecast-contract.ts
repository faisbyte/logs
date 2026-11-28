import { beforeEach, describe, expect, it } from 'vitest';
import { repoForecast, setBudget } from '../../src/cost/forecast.js';
import { enableCost, removeAccount, saveAccount } from '../../src/cost/ingest.js';
import { grantCost } from '../../src/cost/report.js';
import type { Identity } from '../../src/shared/store.js';
import type { SharedStore } from '../../src/shared/tickets.js';
import { costRecord, REPO } from './cost-contract.js';

// The repository forecast on stored cost records (Phase 13, D110, D111). Run on every store.

const OTHER = 'github.com/acme/other';
const NOW = new Date('2026-11-29T15:00:00.000Z');
const DAY = 86_400_000;
const pat: Identity = { repoId: REPO, developerId: 'pat', developerName: 'Pat (PO)', role: 'reader' };
const account = (id: string, repoId = REPO) => ({ repoId, email: `${id}@acme.example`, developerId: id, developerName: id === 'alice' ? 'Alice' : id === 'bob' ? 'Bob' : 'Carol', organizationId: null, billing: null });

/** One record a day for a developer, for `count` days up to (not including) the given date. */
const daily = (developerId: string, usd: number, count: number, until = '2026-11-29', over: object = {}) =>
  Array.from({ length: count }, (_, i) => {
    const at = new Date(Date.parse(`${until}T10:00:00.000Z`) - (i + 1) * DAY).toISOString();
    return costRecord({ key: `${developerId}-${at}-${JSON.stringify(over)}`, at, developerId, developerName: developerId, sessionId: `s-${at}`, costMicros: usd * 1e6, ...over });
  });

export function costForecastContract(name: string, make: () => Promise<SharedStore> | SharedStore) {
  describe(`${name}: cost forecast`, () => {
    let store: SharedStore;
    beforeEach(async () => {
      store = await make();
      await enableCost(store, REPO, new Date('2026-10-01T00:00:00.000Z'));
      for (const id of ['alice', 'bob']) await saveAccount(store, account(id));
      await grantCost(store, REPO, 'pat');
    });
    const forecast = async (who: Identity = pat, now = NOW) => {
      const result = await repoForecast(store, who, now);
      if (result.status !== 'ok') throw new Error(result.status);
      return result.forecast;
    };

    it('adds spending so far this month to a forecast of the days left, for everything its registered developers spend', async () => {
      await store.recordUsage([...daily('alice', 6, 59), ...daily('bob', 4, 59, '2026-11-29', { place: 'outside', repoId: null })]);
      const f = await forecast();
      expect(f).toMatchObject({ repoId: REPO, asOf: '2026-11-29', coverage: 0.8, widened: false, historyDays: 56, developers: 2, unpricedRequests: 0 });
      // November 1 to 28 at $10 a day, then 29 and 30 forecast at $10 a day.
      expect(f.month).toEqual({ from: '2026-11-01', to: '2026-12-01', spentMicros: 280e6, thisRepoMicros: 168e6, low: 300e6, mid: 300e6, high: 300e6, budget: null });
      expect(f.sprint).toBeNull();
    });

    it('counts a removed developer’s spending so far, but forecasts only the developers registered now', async () => {
      await store.recordUsage([...daily('alice', 6, 59), ...daily('bob', 4, 59)]);
      await removeAccount(store, REPO, 'bob@acme.example', NOW);
      const f = await forecast();
      expect(f.developers).toBe(1);
      expect(f.month).toMatchObject({ spentMicros: 280e6, low: 292e6, high: 292e6 });
    });

    it('leaves out developers who are not registered on this repo', async () => {
      await saveAccount(store, account('carol', OTHER));
      await store.recordUsage([...daily('alice', 6, 59), ...daily('carol', 100, 59)]);
      expect((await forecast()).month).toMatchObject({ spentMicros: 168e6, high: 180e6 });
    });

    it('covers the sprint under way, as well as the month', async () => {
      await store.saveSprint(REPO, { name: 'Sprint 9', from: '2026-11-23T00:00:00.000Z', to: '2026-12-07T00:00:00.000Z' });
      await store.recordUsage(daily('alice', 10, 59));
      expect((await forecast()).sprint).toEqual({ name: 'Sprint 9', from: '2026-11-23', to: '2026-12-07', spentMicros: 60e6, thisRepoMicros: 60e6, low: 140e6, mid: 140e6, high: 140e6 });
    });

    it('compares the month with a budget, and says so plainly', async () => {
      await store.recordUsage(daily('alice', 10, 59));
      const status = async (usd: number) => (await setBudget(store, REPO, usd * 1e6), (await forecast()).month.budget);
      expect(await status(400)).toEqual({ micros: 400e6, status: 'within' });
      expect(await status(290)).toEqual({ micros: 290e6, status: 'likely-over' });
      expect(await status(250)).toEqual({ micros: 250e6, status: 'over' });
      await setBudget(store, REPO, null);
      expect((await forecast()).month.budget).toBeNull();
    });

    it('says when an uneven month might or might not go over', async () => {
      await store.recordUsage(daily('alice', 20, 59).filter((_, i) => i % 2));
      await setBudget(store, REPO, 290e6);
      const f = await forecast();
      expect(f.month.low).toBeLessThan(290e6);
      expect(f.month.high).toBeGreaterThan(290e6);
      expect(f.month.budget).toEqual({ micros: 290e6, status: 'may-exceed' });
    });

    it('waits for 4 weeks of tracking before forecasting', async () => {
      await enableCost(store, OTHER, new Date('2026-11-10T09:00:00.000Z'));
      await saveAccount(store, account('alice', OTHER));
      await grantCost(store, OTHER, 'pat');
      expect(await repoForecast(store, { ...pat, repoId: OTHER }, NOW)).toEqual({ status: 'not-enough-data', historyDays: 18, neededDays: 28 });
    });

    it('is for readers with cost access only: never a developer, and nothing where tracking is off', async () => {
      expect(await repoForecast(store, { ...pat, developerId: 'kim' }, NOW)).toEqual({ status: 'none' });
      expect(await repoForecast(store, { ...pat, developerId: 'alice', role: 'developer' }, NOW)).toEqual({ status: 'none' });
      expect(await repoForecast(store, { ...pat, repoId: 'github.com/acme/nope' }, NOW)).toEqual({ status: 'off' });
    });

    it('holds no developer’s name, id or own figure', async () => {
      await store.recordUsage([...daily('alice', 6, 59), ...daily('bob', 4, 59)]);
      expect(JSON.stringify(await forecast())).not.toMatch(/alice|bob/i);
    });

    it('checks itself against the past, and widens the range when it has been wrong too often', async () => {
      await enableCost(store, OTHER, new Date('2026-04-01T00:00:00.000Z'));
      await saveAccount(store, account('alice', OTHER));
      await grantCost(store, OTHER, 'pat');
      // A sudden rise in the middle: forecasts made before it ran far too low.
      await store.recordUsage([...daily('alice', 40, 80), ...daily('alice', 2, 160, '2026-09-10')]);
      const f = await forecast({ ...pat, repoId: OTHER });
      expect(f.accuracy.windows).toBeGreaterThanOrEqual(20);
      expect(f.accuracy.hits / f.accuracy.windows).toBeLessThan(0.7);
      expect(f).toMatchObject({ coverage: 0.9, widened: true });
    });

    it('gives the same forecast each time it is opened that day', async () => {
      await store.recordUsage(daily('alice', 20, 59).filter((_, i) => i % 3));
      expect(await forecast()).toEqual(await forecast(pat, new Date('2026-11-29T23:00:00.000Z')));
    });
  });
}
