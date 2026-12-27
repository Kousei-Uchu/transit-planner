import { expect, type Page } from '@playwright/test';

export const real = process.env.E2E_REAL === '1';
export const FROM = process.env.E2E_FROM ?? (real ? 'Central' : 'Alpha');
export const TO = process.env.E2E_TO ?? (real ? 'Parramatta' : 'Gamma');
export const DATE = process.env.E2E_DATE ?? (real ? '' : '2026-12-08');
export const TIME = process.env.E2E_TIME ?? '08:30';
/** The two stops of the several-stops check. */
export const STOP1 = process.env.E2E_STOP1 ?? (real ? 'Strathfield' : 'Beta');
export const STOP2 = process.env.E2E_STOP2 ?? (real ? 'Parramatta' : 'Gamma');

/** Types into a From/To box and picks the first suggestion. */
export async function pickPlace(page: Page, label: 'From' | 'To', text: string): Promise<void> {
  // Found by the small caption span, not by the label's text: the suggestions sit inside the same label and change its text.
  const field = page.locator('label.field').filter({ has: page.locator('span', { hasText: new RegExp(`^${label}$`) }) }).first();
  const box = field.locator('input');
  await expect(box).toBeEnabled();
  await box.click();
  await box.fill(text);
  // The suggestions are inside the same label as the box. The first one that is a place of the timetable (not the "search addresses" line).
  const hit = field.locator('ul.hits button').filter({ hasNotText: /Search addresses/ }).first();
  await expect(hit).toBeVisible();
  await hit.click();
  await expect(box).toHaveValue(new RegExp(text, 'i'));
}

export async function setWhen(page: Page): Promise<void> {
  if (DATE) await page.getByLabel('Date').fill(DATE);
  await page.getByLabel('Leave at').fill(TIME);
}

/** Opens the planner (with optional query string), fills From, To, date and time, and waits for at least one journey card. */
export async function plan(page: Page, query = '', base = ''): Promise<void> {
  await page.goto(`${base}/${query}`);
  await expect(page.getByRole('heading', { name: 'Sydney Transit Planner' })).toBeVisible();
  await setWhen(page);
  await pickPlace(page, 'From', FROM);
  await pickPlace(page, 'To', TO);
  await expect(page.locator('ol.journeys li').first()).toBeVisible();
}
