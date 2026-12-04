/**
 * P1782: the Artifacts page opens with its two tabs. Tabs, search and New share the first row at desktop, 375px and 320px with
 * nothing scrolling sideways; search opens across the row and finds a letter from the Canvases tab.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestDelivery, createTestDoc, createTestLetter, sealTestLetter } from './helpers/test-letter';

let owner: TestUser;
let sender: TestUser;

test.beforeAll(async () => {
  owner = await createTestUser({ name: 'P1782 Owner' });
  await createTestDoc(owner.user.id, 'Trust draft for search');
  // An unread letter to the owner lights the Letters tab's dot for real (the widest Letters label).
  sender = await createTestUser({ name: 'P1782 Sender' });
  const doc = await createTestDoc(sender.user.id, 'Letter for the dot');
  const letter = await createTestLetter(sender.user.id, doc.id);
  await sealTestLetter(letter.id);
  await createTestDelivery(letter.id, { receiverEmail: owner.email, receiverProfileId: owner.user.id });
});
test.afterAll(async () => {
  if (owner) await deleteTestUser(owner.user.id);
  if (sender) await deleteTestUser(sender.user.id);
});

/** The tab area shrinks rather than widening the row, so an overflow shows as tabs running under the search icon, never as a
 * wider header. Check that: the tabs fit their own box and end before the first control, and the last control ends inside. */
async function noOverlap(page: Page) {
  return page.locator('[data-page-header]').evaluate(header => {
    const list = header.querySelector('[role="tablist"]')!;
    const box = list.parentElement!;
    const controls = [...header.children].filter(c => c !== box && !c.classList.contains('sr-only'));
    const first = controls[0]!.getBoundingClientRect();
    const last = controls[controls.length - 1]!.getBoundingClientRect();
    return {
      tabsFit: box.scrollWidth <= box.clientWidth,
      tabsEndBeforeControls: list.getBoundingClientRect().right <= first.left + 0.5,
      lastInside: last.right <= header.getBoundingClientRect().right + 0.5,
    };
  });
}

async function rowFits(page: Page, buttons: string[]) {
  const header = page.locator('[data-page-header]');
  // measure with the real font: a fallback font is wider, and a busy machine can measure before it loads
  await page.evaluate(() => document.fonts.ready);
  await expect(header.getByRole('tablist')).toBeVisible();
  const box = await header.evaluate(el => ({ scroll: el.scrollWidth, client: el.clientWidth, doc: document.documentElement.scrollWidth, vw: window.innerWidth }));
  expect(box.scroll).toBeLessThanOrEqual(box.client);
  expect(await noOverlap(page)).toEqual({ tabsFit: true, tabsEndBeforeControls: true, lastInside: true });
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
  // one row: the tabs, search (the open field from 640px, P1792; the icon below that) and New sit on the same line
  const wide = await page.evaluate(() => window.innerWidth >= 640);
  const tops = await Promise.all([
    header.getByRole('tab', { name: /^Letters/ }),
    wide ? header.getByRole('searchbox') : header.getByRole('button', { name: 'Search artifacts' }),
  ].map(async l => (await l.boundingBox())!.y + (await l.boundingBox())!.height / 2));
  expect(Math.abs(tops[0] - tops[1])).toBeLessThan(8);
}

// 640: the narrowest width with the open field in the row (P1792)
for (const [label, width] of [['desktop', 1440], ['640', 640], ['375', 375], ['320', 320]] as const) {
  test(`header row fits at ${label}`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await setTestSession(page, owner.email);
    await page.goto('/artifacts?tab=letters');
    await expect(page.getByText('Trust draft for search')).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => window.innerWidth)).toBe(width);
    const search = width >= 640 ? [] : ['Search artifacts'];
    await rowFits(page, [...search, 'New letter']);
    await page.screenshot({ path: info.outputPath(`letters-${label}.png`) });
    await page.getByRole('tab', { name: /^Canvases/ }).click();
    await expect(page.getByRole('tab', { name: /^Canvases/ })).toHaveAttribute('aria-selected', 'true');
    // this account has canvas drafting off, so Canvases shows no New button (as before P1782)
    await rowFits(page, search);
    await page.screenshot({ path: info.outputPath(`canvases-${label}.png`) });
    // Widest case: both tab dots AND a New button on Canvases. The Letters dot is real (seeded above). This account has canvas
    // drafting off and nothing shared to it, so the Canvases dot and the New canvas button are STAND-INS of the same size:
    // an 8px dot (h-2 w-2) in the tab, and a 40px box after search (New canvas is "+" only below 360px and New at most
    // ~"+ New" below 640px; the same NEW_BUTTON class as New letter, measured above).
    await expect(page.getByRole('tab', { name: 'Letters, new' })).toBeVisible({ timeout: 20_000 });
    await page.evaluate(newWidth => {
      const tab = [...document.querySelectorAll('[data-page-header] [role="tab"]')].find(t => t.textContent?.startsWith('Canvases'))!;
      const dot = document.createElement('span');
      dot.className = 'h-2 w-2 shrink-0 rounded-full bg-blue-600';
      tab.appendChild(dot);
      const stand = document.createElement('div');
      stand.style.cssText = `width:${newWidth}px;height:40px;flex-shrink:0`;
      stand.setAttribute('data-standin', 'new-canvas');
      document.querySelector('[data-page-header]')!.appendChild(stand);
    }, await page.evaluate(() => (window.innerWidth < 360 ? 40 : window.innerWidth < 640 ? 76 : 136)));
    await page.evaluate(() => document.fonts.ready);
    expect(await noOverlap(page), 'both dots + New on Canvases fits').toEqual({ tabsFit: true, tabsEndBeforeControls: true, lastInside: true });
    await page.screenshot({ path: info.outputPath(`worst-${label}.png`) });
    await page.reload();
    await expect(page.getByRole('tab', { name: /^Canvases/ })).toHaveAttribute('aria-selected', 'true');
    // search from Canvases finds the letter draft and names where it lives
    if (width < 640) await page.getByRole('button', { name: 'Search artifacts' }).click();
    await page.getByRole('searchbox', { name: 'Search artifacts by title' }).fill('trust');
    await expect(page.getByTestId('artifact-meta').first()).toContainText('Letters · Drafts', { timeout: 20_000 });
    // every list answers: the loading line goes away (a canvas read that never settles would keep it)
    await expect(page.getByText('Loading more…')).toHaveCount(0, { timeout: 20_000 });
    // P1784/P1792: below 640px the field opens on its own row; from 640px it sits in the row. Either way the row still fits.
    const field = await page.getByRole('searchbox').boundingBox();
    const headerBox = await page.locator('[data-page-header]').boundingBox();
    if (width < 640) expect(field!.y).toBeGreaterThanOrEqual(headerBox!.y + headerBox!.height - 1);
    else expect(field!.y + field!.height).toBeLessThanOrEqual(headerBox!.y + headerBox!.height + 1);
    // Whether New canvas shows depends on the project's canvas drafting flag, which this test does not set, so the row is
    // checked for fit and overlap without naming its buttons.
    await page.evaluate(() => document.fonts.ready);
    await expect(page.locator('[data-page-header]').getByRole('tablist')).toBeVisible();
    expect(await noOverlap(page)).toEqual({ tabsFit: true, tabsEndBeforeControls: true, lastInside: true });
    await page.screenshot({ path: info.outputPath(`search-${label}.png`) });
  });
}
