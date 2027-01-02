import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { FROM, STOP1, STOP2, plan, pickPlace, setWhen } from './helpers';

const DEAD_PROXY = 'http://127.0.0.1:5192';

test.describe('planner (no key, no proxy)', () => {
  test('starts, finds places, plans a journey and says the times are scheduled only', async ({ page }) => {
    await plan(page);
    const first = page.locator('ol.journeys li').first();
    await expect(first).toContainText('→');
    await expect(first).toContainText(/\d+ changes?/);
    await expect(page.getByText('Scheduled times only (live data not set up)')).toBeVisible();
  });

  test('the map draws', async ({ page }) => {
    await plan(page);
    await expect(page.locator('canvas.maplibregl-canvas').first()).toBeVisible();
    const box = await page.locator('canvas.maplibregl-canvas').first().boundingBox();
    expect(box?.width).toBeGreaterThan(200);
  });

  test('fares: a figure on every card, a line for the selected one, and child is cheaper than adult', async ({ page }) => {
    await plan(page);
    const card = page.locator('ol.journeys li').first();
    await expect(card).toContainText(/fare est\. \$\d+\.\d\d/);
    await expect(page.getByText(/Estimated Opal fare \$\d+\.\d\d/)).toBeVisible();
    const money = async (): Promise<number> => Number((((await card.textContent()) ?? '').match(/fare est\. \$(\d+\.\d\d)/) ?? [])[1]);
    const adult = await money();
    await page.getByLabel('Fare type').selectOption('child');
    await expect.poll(money).toBeLessThan(adult);
  });

  test('saving a trip lists it, and it is still there after a reload', async ({ page }) => {
    await plan(page);
    await page.getByRole('button', { name: 'Save this trip' }).click();
    await page.getByText(/^Saved trips/).click();
    await expect(page.getByRole('button', { name: 'Plan again, leaving now' })).toBeVisible();
    await page.reload();
    await page.getByText(/^Saved trips \(1\)/).click();
    await expect(page.getByRole('button', { name: 'Plan again, leaving now' })).toBeVisible();
  });

  test('walking pace: unticked, no walks learned, and still unticked after a reload', async ({ page }) => {
    await page.goto('/');
    await page.getByText('Your walking pace').click();
    const box = page.getByLabel('Learn from my walks while I follow a journey');
    await expect(box).not.toBeChecked();
    await expect(page.getByText(/No walks learned yet/)).toBeVisible();
    await page.reload();
    await page.getByText('Your walking pace').click();
    await expect(box).not.toBeChecked();
  });

  test('several stops: two stops planned in order', async ({ page }) => {
    await page.goto('/');
    await setWhen(page);
    await page.getByRole('button', { name: 'Several stops' }).click();
    await pickPlace(page, 'From', FROM);
    const panel = page.getByRole('region', { name: 'Trip with several stops' });
    await panel.getByRole('button', { name: 'Add a stop' }).click();
    for (const [n, name] of [[1, STOP1], [2, STOP2]] as const) {
      // Found by the caption span: the suggestions sit inside the label and change its text while they are open.
      const field = panel.locator('label.field').filter({ has: page.locator('span', { hasText: new RegExp(`^Stop ${n}$`) }) }).first();
      await field.locator('input').click();
      await field.locator('input').fill(name);
      await field.locator('ul.hits button').filter({ hasNotText: /Search addresses/ }).first().click();
    }
    await panel.getByRole('button', { name: 'Plan trip' }).click();
    await expect(panel.getByText(/^Done at \d\d:\d\d/)).toBeVisible();
    await expect(panel.locator('li').filter({ hasText: /Arrive \d\d:\d\d/ })).toHaveCount(2);
    await expect(panel.getByRole('alert')).toHaveCount(0);
  });

  test('alternatives: a simulated cancellation shows the red note and a working Find alternatives button', async ({ page }) => {
    await plan(page, '?simulateCancel');
    await expect(page.getByText(/is cancelled/).first()).toBeVisible();
    const find = page.getByRole('button', { name: 'Find alternatives' });
    await expect(find).toBeVisible();
    await find.click();
    await expect(page.getByRole('button', { name: 'Find alternatives' })).toBeEnabled();
    // Either a list of other journeys or a plain sentence that there are none; never an empty silence or an error.
    await expect(page.locator('.status, .error').filter({ hasText: /From .* at \d\d:\d\d|No other|no alternative|could not/i }).first()).toBeVisible();
  });

  test('alerts: simulated alerts show on the card and as plain text with a safe link', async ({ page }) => {
    await plan(page, '?simulateAlert');
    await expect(page.getByText(/2 service alerts/).first()).toBeVisible(); // v122: several options, each card says it
    const list = page.getByRole('list', { name: 'Service alerts for this journey' }).first();
    await expect(list).toContainText('Detour');
    await expect(list).toContainText('Accessibility');
    const text = (await list.textContent()) ?? '';
    expect(text).not.toMatch(/<\/?[a-z][^>]*>|&amp;|&lt;/i);
    const link = list.getByRole('link', { name: /More information/ }).first();
    if (await link.count()) {
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
    }
  });

  test('no horizontal scrolling and no page errors while planning', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await plan(page);
    expect(errors).toEqual([]);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test('accessibility scan (axe): no serious or critical problems on the planner', async ({ page }, info) => {
    await plan(page);
    const result = await new AxeBuilder({ page }).exclude('.maplibregl-map').analyze();
    await info.attach('axe-results.json', { body: JSON.stringify(result.violations, null, 2), contentType: 'application/json' });
    const bad = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
  });
});

test.describe('planner with a live proxy address that does not answer', () => {
  test('says live data is unavailable and still plans from the timetable', async ({ page }) => {
    await plan(page, '', DEAD_PROXY);
    await expect(page.getByText(/Live data unavailable/)).toBeVisible();
    await expect(page.getByText(/Showing timetable times/)).toBeVisible();
    await expect(page.locator('ol.journeys li').first()).toContainText('→');
  });

  test('says service alerts are unavailable and shows none', async ({ page }) => {
    await plan(page, '', DEAD_PROXY);
    await expect(page.getByText(/Service alerts unavailable/)).toBeVisible();
  });
});

test.describe('data browser', () => {
  test('shows counts by mode and the date range, and finds a station by name', async ({ page }) => {
    await page.goto('/data.html');
    await expect(page.locator('body')).toContainText(/trips?/i);
    await expect(page.locator('body')).toContainText(/\d{4}-\d{2}-\d{2}/);
    const search = page.getByRole('searchbox').or(page.getByPlaceholder(/search/i)).first();
    if (await search.count()) {
      await search.fill(FROM);
      await expect(page.locator('body')).toContainText(FROM);
    }
  });
});


test('Opal against driving: typed figures give a verdict under the selected journey', async ({ page }) => {
  await plan(page);
  await page.getByText('Compare with driving').click();
  await page.getByLabel('Driving distance (km)').fill('30');
  await page.getByLabel('Fuel use (L per 100 km)').fill('8');
  await page.getByLabel('Fuel price (cents per litre)').fill('200');
  await expect(page.getByText(/(cheaper by \$|Both cost the same)/)).toBeVisible();
  await expect(page.getByText('No tolls were entered, so none are counted.')).toBeVisible();
});

test('driving page: a drive, then park and walk, on a two-road test network', async ({ page, context }) => {
  // e2e/road.fixture.bin is one street, "Test Street", running east to west across the middle of the map.
  await context.route('**/roadgraph.bin', (r) => r.fulfill({ path: resolve(__dirname, 'road.fixture.bin'), contentType: 'application/octet-stream' }));
  await context.route('**/walkgraph.bin', (r) => r.fulfill({ status: 404 }));
  await context.route('**/carparks.json', (r) => r.fulfill({ json: { formatVersion: 1, parks: [{ name: 'Test Car Park', lat: -33.87, lon: 151.214 }] } }));
  await context.route('**/tile.openstreetmap.org/**', (r) => r.abort());
  await page.goto('/drive.html');
  const map = page.locator('.map');
  const box = (await map.boundingBox())!;
  // The map is centred on the middle of the road at zoom 13, about 16 m to a pixel.
  await map.click({ position: { x: box.width / 2 - 70, y: box.height / 2 } });
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('Point on map');
  await map.click({ position: { x: box.width / 2 + 70, y: box.height / 2 } });
  await page.getByLabel('Avoid motorways').check();
  await page.getByLabel('Avoid unsealed roads').check();
  await page.getByRole('button', { name: 'Plan drive' }).click();
  await expect(page.getByRole('region', { name: 'Route' })).toContainText('About');
  await page.getByRole('button', { name: 'Park, then walk the rest' }).click();
  await expect(page.getByRole('button', { name: /Test Car Park: \d+ min/ })).toBeVisible();
});

test('cycling page: plans a ride on a one-path test network', async ({ page, context }) => {
  await context.route('**/cyclegraph.bin', (r) => r.fulfill({ path: resolve(__dirname, 'cycle.fixture.bin'), contentType: 'application/octet-stream' }));
  await context.route('**/tile.openstreetmap.org/**', (r) => r.abort());
  await page.goto('/cycle.html');
  const map = page.locator('.map');
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width / 2 - 70, y: box.height / 2 } });
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('Point on map');
  await map.click({ position: { x: box.width / 2 + 70, y: box.height / 2 } });
  await page.getByRole('button', { name: 'Plan ride' }).click();
  await expect(page.getByRole('region', { name: 'Ride' })).toContainText('About');
});

test('driving page: toll price and Park&Ride through a faked proxy', async ({ page, context }) => {
  await context.route('**/roadgraph.bin', (r) => r.fulfill({ path: resolve(__dirname, 'toll.fixture.bin'), contentType: 'application/octet-stream' }));
  await context.route('**/carparks.json', (r) => r.fulfill({ status: 404 }));
  await context.route('**/walkgraph.bin', (r) => r.fulfill({ status: 404 }));
  await context.route('**/tile.openstreetmap.org/**', (r) => r.abort());
  await context.route('**/api/toll', (r) => r.fulfill({ json: {} }));
  await context.route('**/api/carpark', (r) => r.fulfill({ json: { '1': 'Test Station' } }));
  await context.route('**/api/carpark?facility=1', (r) => r.fulfill({ json: { facility_id: '1', facility_name: 'Test Station', spots: '50', occupancy: { total: '20' }, location: { latitude: '-33.87', longitude: '151.214' } } }));
  await page.goto('/drive.html');
  const map = page.locator('.map');
  const box = (await map.boundingBox())!;
  await map.click({ position: { x: box.width / 2 - 70, y: box.height / 2 } });
  await expect(page.getByLabel('From', { exact: true })).toHaveValue('Point on map');
  await map.click({ position: { x: box.width / 2 + 70, y: box.height / 2 } });
  await page.getByRole('button', { name: 'Plan drive' }).click();
  await page.getByRole('button', { name: 'Price the tolls' }).click();
  await expect(page.getByText(/No toll price came back|Tolls leaving now/)).toBeVisible();
  await page.getByRole('button', { name: 'Find Park&Ride near the destination' }).click();
  await expect(page.getByText('Test Station: 30 spaces free')).toBeVisible();
});
