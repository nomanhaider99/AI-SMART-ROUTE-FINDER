/** Further key journeys: planning ahead, signing in, and running the system. */
import { expect, test, type Page } from '@playwright/test';
import { routeResponseSchema } from '@trf/shared';
import { GRID_SIZE, gridPoint } from './fixture';
import { blockTiles } from './map-helpers';
import { E2E_ADMIN } from './settings';

const a = gridPoint(0, 0);
const b = gridPoint(GRID_SIZE - 1, GRID_SIZE - 1);
const TRIP = `from=${a.lat},${a.lng}&to=${b.lat},${b.lng}`;
const PASSWORD = 'a long end-to-end password';

/** Tomorrow in Karachi, as the date part of a datetime-local value. */
const tomorrow = () => new Date(Date.now() + 29 * 60 * 60_000).toISOString().slice(0, 10);

async function logIn(page: Page, email: string, password: string): Promise<void> {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('main').getByRole('button', { name: 'Log in' }).click();
}

test('planning ahead: rush hour takes longer than the middle of the night', async ({ page }) => {
  await blockTiles(page);
  await page.goto(`/map?${TRIP}`);
  await page.getByRole('radio', { name: 'Choose a time' }).check();
  const time = page.getByLabel('Departure date and time in Karachi');
  const search = async (button: () => ReturnType<Page['getByRole']>) => {
    const pending = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/v1/route' &&
        response.request().method() === 'POST',
    );
    await button().click();
    return routeResponseSchema.parse(await (await pending).json());
  };

  await time.fill(`${tomorrow()}T03:00`);
  const night = await search(() => page.getByRole('button', { name: 'Find route' }));
  expect(night.trafficSource).toBe('forecast');
  await expect(page.getByTestId('results')).toContainText('Using forecast traffic');

  await time.fill(`${tomorrow()}T08:30`);
  await expect(page.getByText('You changed the settings')).toBeVisible();
  const rush = await search(() => page.getByRole('button', { name: /^Search again with/ }));
  expect(rush.result.durationS).toBeGreaterThan(night.result.durationS ?? Infinity);
  await expect(page.getByTestId('eta')).toBeVisible();
  // The address bar describes the trip, so it can be shared.
  await expect(page).toHaveURL(/at=\d{4}-\d{2}-\d{2}T08%3A30/);
});

test('signing in returns you to your page, and never to another website', async ({ page }) => {
  await blockTiles(page);
  const email = `returning-${Date.now()}@example.com`;
  await page.goto('/register?next=/saved');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).last().click();
  await expect(page).toHaveURL(/\/saved$/);
  await page.getByRole('button', { name: 'Log out' }).click();

  await page.getByRole('main').getByRole('link', { name: 'Log in' }).click();
  await logIn(page, email, 'the wrong password');
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'Email or password is incorrect',
  );
  await logIn(page, email, PASSWORD);
  await expect(page).toHaveURL(/\/saved$/);
  await expect(page.getByText('Nothing saved yet.')).toBeVisible();

  // The session survives a reload, but gives no admin access.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0);
  await page.goto('/admin');
  await expect(page.getByRole('main').getByRole('alert')).toContainText(
    'This page is for administrators',
  );
  expect((await page.request.get('/api/v1/admin/stats')).status()).toBe(403);

  await page.getByRole('button', { name: 'Log out' }).click();
  await page.goto('/login?next=https://example.com/steal');
  await logIn(page, email, PASSWORD);
  await expect(page).toHaveURL(/localhost:\d+\/map/);
});

test('an admin reviews usage, forces a traffic scenario and moderates a report', async ({
  page,
  browser,
}) => {
  await blockTiles(page);

  // Another visitor searches and reports a problem.
  const visitor = await browser.newContext();
  const reporter = `reporter-${Date.now()}@example.com`;
  const api = visitor.request;
  expect(
    (
      await api.post('/api/v1/auth/register', { data: { email: reporter, password: PASSWORD } })
    ).status(),
  ).toBe(201);
  expect((await api.post('/api/v1/route/compare', { data: { start: a, end: b } })).status()).toBe(
    200,
  );
  expect(
    (await api.post('/api/v1/incidents', { data: { edgeId: 1, type: 'accident' } })).status(),
  ).toBe(201);
  await visitor.close();

  await page.goto('/login?next=/admin');
  await logIn(page, E2E_ADMIN.email, E2E_ADMIN.password);
  await expect(page.getByRole('heading', { name: 'Admin dashboard' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Admin' })).toBeVisible();

  await test.step('usage statistics', async () => {
    await expect(page.getByTestId('total-queries')).not.toHaveText('0');
    const table = page.getByRole('table', { name: /Averages per algorithm for fastest/ });
    for (const name of ['BFS', 'DFS', 'UCS', 'Greedy', 'A*']) {
      await expect(table.getByRole('rowheader', { name, exact: true })).toBeVisible();
    }
  });

  await test.step('force rush hour, see it on the map, return to normal', async () => {
    const status = page.getByTestId('scenario-status');
    await expect(status).toContainText('Normal traffic');
    await page.getByRole('button', { name: /^Rush hour/ }).click();
    await expect(status).toContainText(/Rush hour until \d{2}:\d{2}/);

    await page.goto(`/map?${TRIP}`);
    await expect(page.getByText('Simulated: rush hour')).toBeVisible();

    await page.goto('/admin');
    await page.getByRole('button', { name: /^Normal traffic/ }).click();
    await expect(page.getByTestId('scenario-status')).toContainText('Normal traffic.');
  });

  await test.step('resolve the report', async () => {
    const row = page.getByRole('row').filter({ hasText: reporter });
    await expect(row).toContainText('open');
    await row.getByRole('button', { name: /^Resolve the accident/ }).click();
    await expect(row).toContainText('resolved');
    await expect(row.getByRole('button')).toHaveCount(0);
  });
});
