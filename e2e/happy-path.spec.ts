/**
 * The Phase 4 "done when" journey against the real web app, API and database:
 * register, route, compare, animate, report a closure, save.
 */
import { expect, test, type Page, type Response } from '@playwright/test';
import { compareResponseSchema, incidentResponseSchema, routeResponseSchema } from '@trf/shared';
import { GRID_SIZE, gridPoint } from './fixture';
import { blockTiles, screenPosition } from './map-helpers';

const routeResponse = (page: Page, path: '/api/v1/route' | '/api/v1/route/compare') =>
  page.waitForResponse(
    (response: Response) =>
      new URL(response.url()).pathname === path && response.request().method() === 'POST',
  );

test('a new user can route, compare, animate, report a closure and save', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await blockTiles(page);

  await test.step('register', async () => {
    await page.goto('/');
    await page.getByRole('banner').getByRole('link', { name: 'Create account' }).click();
    await page.getByLabel('Email').fill(`e2e-${Date.now()}@example.com`);
    await page.getByLabel('Password').fill('a long end-to-end password');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page).toHaveURL(/\/map/);
    await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible();
  });

  await test.step('choose the start by keyboard search', async () => {
    const start = page.getByRole('combobox', { name: 'Start' });
    await start.fill('Avenue 1');
    await expect(page.getByRole('option', { name: /Test Avenue 1/ })).toBeVisible();
    await start.press('ArrowDown');
    await start.press('Enter');
    await expect(start).toHaveValue('Test Avenue 1');
  });

  await test.step('choose the destination by clicking the map', async () => {
    const corner = await screenPosition(page, gridPoint(GRID_SIZE - 1, GRID_SIZE - 1));
    await page.mouse.click(corner.x, corner.y);
    await expect(page.getByRole('combobox', { name: 'Destination' })).toHaveValue(
      'Point on the map',
    );
    await expect(page.getByTitle('Destination (drag to move)')).toBeVisible();
  });

  await test.step('find a route', async () => {
    const pending = routeResponse(page, '/api/v1/route');
    await page.getByRole('button', { name: 'Find route' }).click();
    const body = routeResponseSchema.parse(await (await pending).json());
    expect(body.result.found).toBe(true);
    await expect(page.getByTestId('duration')).toContainText('min');
    await expect(page.getByTestId('distance')).toBeVisible();
    await expect(page.getByTestId('eta')).toBeVisible();
    await expect(page.locator('path.route-line')).toBeAttached();
  });

  await test.step('compare all five algorithms', async () => {
    const pending = routeResponse(page, '/api/v1/route/compare');
    await page.getByRole('button', { name: 'Compare all' }).click();
    const { results } = compareResponseSchema.parse(await (await pending).json());
    expect(results).toHaveLength(5);
    const comparison = page.getByRole('region', { name: 'Algorithm comparison' });
    await expect(comparison.getByRole('row')).toHaveCount(6);
    await expect(comparison.getByRole('row', { name: /A\*/ })).toContainText('optimal');
    await expect(comparison.getByRole('figure')).toHaveCount(3);
  });

  await test.step('animate a search: play, pause, speed, finish', async () => {
    await page.getByRole('radio', { name: 'UCS' }).last().check();
    await page.getByRole('button', { name: 'Animate the UCS search' }).click();
    const player = page.getByRole('region', { name: 'Search animation' });
    await expect(player).toBeVisible();
    await expect(page.getByTestId('exploration-canvas')).toBeAttached();

    await player.getByRole('button', { name: 'Back to the beginning' }).click();
    await expect(page.getByTestId('animation-progress')).toContainText(/^0 of/);
    await player.getByRole('slider', { name: 'Speed' }).fill('0');
    await player.getByRole('button', { name: 'Play' }).click();
    await expect(page.getByTestId('animation-progress')).toContainText(/^[1-9]/);
    await player.getByRole('button', { name: 'Pause' }).click();
    const paused = await page.getByTestId('animation-progress').innerText();
    await page.waitForTimeout(600);
    await expect(page.getByTestId('animation-progress')).toHaveText(paused);

    await player.getByRole('slider', { name: 'Speed' }).fill('100');
    await player.getByRole('button', { name: 'Play' }).click();
    await expect(page.getByTestId('animation-progress')).toContainText('finished');
    await player.getByRole('button', { name: 'Close the animation' }).click();
    await expect(player).toBeHidden();
  });

  await test.step('see the live problem formulation', async () => {
    await page.getByText('Problem formulation', { exact: true }).click();
    const panel = page.getByTestId('problem-formulation');
    await expect(panel).toContainText('36 nodes');
    await expect(page.getByTestId('action-count')).toHaveText(/^[234]$/);
    await expect(panel).toContainText('40 km/h');
    await expect(page.getByTestId('h-start')).toBeVisible();
    await expect(panel).toContainText('(optimal)');
  });

  await test.step('report a closure on the route, which then goes round it', async () => {
    const pending = routeResponse(page, '/api/v1/route');
    await page.getByRole('radio', { name: 'A*', exact: true }).first().check({ force: true });
    await page.getByRole('button', { name: 'Find route' }).click();
    const before = routeResponseSchema.parse(await (await pending).json()).result;

    await page.getByRole('button', { name: 'Report a road problem' }).click();
    // The middle of a segment half way along the route.
    const index = Math.floor(before.geometry.length / 2);
    const [aLat, aLng] = before.geometry[index - 1] ?? [0, 0];
    const [bLat, bLng] = before.geometry[index] ?? [0, 0];
    const target = await screenPosition(page, { lat: (aLat + bLat) / 2, lng: (aLng + bLng) / 2 });
    await page.mouse.click(target.x, target.y);
    await expect(page.getByTestId('chosen-road')).toContainText('Test');

    const rerouted = routeResponse(page, '/api/v1/route');
    const reported = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/incidents') && response.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Block this road' }).click();
    const { incident } = incidentResponseSchema.parse(await (await reported).json());
    const after = routeResponseSchema.parse(await (await rerouted).json()).result;

    expect(before.pathEdgeIds.some((id) => incident.affectedEdgeIds.includes(id))).toBe(true);
    expect(after.found).toBe(true);
    expect(after.pathEdgeIds.some((id) => incident.affectedEdgeIds.includes(id))).toBe(false);
    await expect(page.getByText('Road blocked. Your route has been recalculated.')).toBeVisible();
    await expect(page.getByTitle('Road closed')).toBeAttached();
    await expect(page.getByRole('list', { name: 'Reported road problems' })).toContainText(
      'reported by you',
    );
  });

  await test.step('resolve the closure', async () => {
    await page.getByRole('button', { name: /^Resolve:/ }).click();
    await expect(page.getByText('Resolved. The road is open again.')).toBeVisible();
    await expect(page.getByTitle('Road closed')).toHaveCount(0);
  });

  await test.step('save the route and reopen it', async () => {
    await page.getByLabel('Save this route as').fill('My test commute');
    await page.getByRole('button', { name: 'Save route' }).click();
    await expect(page.getByText('Route saved.')).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Saved' })
      .click();
    await expect(page.getByRole('heading', { name: 'My test commute' })).toBeVisible();
    await page.getByRole('link', { name: 'Open My test commute on the map' }).click();
    await expect(page.getByTestId('duration')).toBeVisible();
  });

  await test.step('see the history', async () => {
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'History' })
      .click();
    await expect(page.getByRole('heading', { name: 'Compared all algorithms' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'A* search' }).first()).toBeVisible();
  });

  await test.step('delete the saved route and log out', async () => {
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Saved' })
      .click();
    await page.getByRole('button', { name: 'Delete My test commute' }).click();
    await page.getByRole('button', { name: 'Confirm deleting My test commute' }).click();
    await expect(page.getByText('Nothing saved yet.')).toBeVisible();
    await page.getByRole('button', { name: 'Log out' }).click();
    await expect(page.getByText('Log in to see your saved routes.')).toBeVisible();
  });

  expect(pageErrors).toEqual([]);
});

test('works signed out on a phone, in dark mode, without sideways scrolling', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 375, height: 740 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await blockTiles(page);
  const a = gridPoint(0, 0);
  const b = gridPoint(GRID_SIZE - 1, GRID_SIZE - 1);
  await page.goto(`/map?from=${a.lat},${a.lng}&to=${b.lat},${b.lng}&run=single`);

  await expect(page.getByTestId('duration')).toBeVisible();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.getByText('to save this route.')).toBeVisible();
  // The traffic key starts closed so it does not cover a small map.
  await expect(page.getByRole('list', { name: 'Traffic colour key' })).toBeHidden();

  // With reduced motion, the animation waits to be started.
  await page.getByRole('button', { name: 'Animate the A* search' }).click();
  await expect(page.getByTestId('animation-progress')).toContainText(/^0 of/);

  for (const path of ['/', '/map', '/problem', '/login', '/register', '/saved', '/history']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await context.close();
});
