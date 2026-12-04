/**
 * P1782: the Artifacts page opens with its two tabs. Tabs, search and New share the first row at desktop, 375px and 320px with
 * nothing scrolling sideways; search opens across the row and finds a letter from the Canvases tab.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestDoc } from './helpers/test-letter';

let owner: TestUser;

test.beforeAll(async () => {
  owner = await createTestUser({ name: 'P1782 Owner' });
  await createTestDoc(owner.user.id, 'Trust draft for search');
});
test.afterAll(async () => {
  if (owner) await deleteTestUser(owner.user.id);
});

async function rowFits(page: Page, buttons: string[]) {
  const header = page.locator('[data-page-header]');
  await expect(header.getByRole('tablist')).toBeVisible();
  const box = await header.evaluate(el => ({ scroll: el.scrollWidth, client: el.clientWidth, doc: document.documentElement.scrollWidth, vw: window.innerWidth }));
  expect(box.scroll).toBeLessThanOrEqual(box.client);
  // the row's controls are 40px targets, named one by one (a list taken mid-render can lose a button)
  for (const name of buttons) {
    const b = header.getByRole('button', { name, exact: true });
    await expect(b).toBeVisible();
    const r = (await b.boundingBox())!;
    expect(r.width, name).toBeGreaterThanOrEqual(40);
    expect(r.height, name).toBeGreaterThanOrEqual(40);
  }
  await expect(header.getByRole('button')).toHaveCount(buttons.length);
  expect(box.doc).toBeLessThanOrEqual(box.vw);
  // one row: the tabs, the search icon and New sit on the same line
  const tops = await Promise.all([
    header.getByRole('tab', { name: /^Letters/ }),
    header.getByRole('button', { name: 'Search artifacts' }),
  ].map(async l => (await l.boundingBox())!.y + (await l.boundingBox())!.height / 2));
  expect(Math.abs(tops[0] - tops[1])).toBeLessThan(8);
}

for (const [label, width] of [['desktop', 1440], ['375', 375], ['320', 320]] as const) {
  test(`header row fits at ${label}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await setTestSession(page, owner.email);
    await page.goto('/artifacts?tab=letters');
    await expect(page.getByText('Trust draft for search')).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => window.innerWidth)).toBe(width);
    await rowFits(page, ['Search artifacts', 'New letter']);
    await page.screenshot({ path: info.outputPath(`letters-${label}.png`) });
    await page.getByRole('tab', { name: /^Canvases/ }).click();
    await expect(page.getByRole('tab', { name: /^Canvases/ })).toHaveAttribute('aria-selected', 'true');
    // this account has canvas drafting off, so Canvases shows no New button (as before P1782)
    await rowFits(page, ['Search artifacts']);
    await page.screenshot({ path: info.outputPath(`canvases-${label}.png`) });
    // search from Canvases finds the letter draft and names where it lives
    await page.getByRole('button', { name: 'Search artifacts' }).click();
    await page.getByRole('searchbox', { name: 'Search artifacts by title' }).fill('trust');
    await expect(page.getByTestId('artifact-meta').first()).toContainText('Letters · Drafts', { timeout: 20_000 });
    // every list answers: the loading line goes away (a canvas read that never settles would keep it)
    await expect(page.getByText('Loading more…')).toHaveCount(0, { timeout: 20_000 });
    await page.screenshot({ path: info.outputPath(`search-${label}.png`) });
  });
}
