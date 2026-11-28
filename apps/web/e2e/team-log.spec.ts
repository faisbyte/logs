import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// The Team log view end to end (Phase 14.6, D112, D113).

const seed = () => JSON.parse(readFileSync(new URL('./.data/seed.json', import.meta.url), 'utf8')) as Record<'repoId' | 'developer' | 'reader', string>;
const API = 'http://127.0.0.1:8799';

async function signIn(page: Page, token: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Your token').fill(token);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/sign-in/);
}
const log = (page: Page) => page.getByRole('region', { name: 'The log' }).locator('pre');

test('a developer reads every shared session in full, filters it, and downloads exactly that', async ({ page }) => {
  await signIn(page, seed().developer);
  await page.getByRole('link', { name: 'Team log' }).click();
  await expect(log(page)).toContainText('# Team log: github.com/acme/webapp');
  await expect(log(page)).toContainText('2 sessions from 2 developers.');
  await expect(log(page)).toContainText('Counting failures in process memory. Why: Counts reset on every deploy.');
  await page.getByLabel('Ticket').fill('PROJ-202');
  await page.getByRole('button', { name: 'Show' }).click();
  await expect(page).toHaveURL(/ticket=PROJ-202/);
  await expect(log(page)).toContainText('Only sessions on PROJ-202: 1 session from 1 developer.');
  const download = await page.request.get(await page.getByRole('link', { name: 'Download as Markdown' }).getAttribute('href') as string);
  expect(download.headers()['content-type']).toContain('text/markdown');
  expect(await download.text()).toBe(await log(page).innerText());
});

test('a reader gets no link, no page, and 403 from the server', async ({ page, request }) => {
  await signIn(page, seed().reader);
  await expect(page.getByRole('link', { name: 'Team log' })).toHaveCount(0);
  await page.goto('/team-log');
  await expect(page.getByRole('heading', { level: 1, name: 'Nothing here' })).toBeVisible();
  const session = (await page.context().cookies()).find((c) => c.name === 'logs_session')!.value;
  expect((await request.get(`${API}/v1/team-log?repoId=${encodeURIComponent(seed().repoId)}`, { headers: { authorization: `Session ${session}` } })).status()).toBe(403);
  expect((await page.request.get('/team-log/download')).status()).toBe(403);
});

for (const theme of ['dark', 'light'] as const) {
  test(`passes axe and doesn't scroll sideways at 360px, in the ${theme} theme`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem('logs-theme', t), theme);
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, seed().developer);
    await page.goto('/team-log');
    const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(result.violations.map((v) => `${v.id} (${v.nodes.length})`)).toEqual([]);
    await page.setViewportSize({ width: 360, height: 780 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
}
