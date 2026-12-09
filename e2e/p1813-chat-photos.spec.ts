/**
 * @file p1813-chat-photos.spec.ts
 *
 * P1813 photos in chat, in the real UI, NOTHING mocked: the `chat-media` edge function and its private bucket are the
 * deployed TEST ones. Two users (A, B) in a 1:1 DM.
 *   1. smoke: the chat loads and logs no console errors.
 *   2. the paperclip opens a menu with the Photo row and the existing Clarity item.
 *   3. A stages 2 photos + a caption and sends; the tray clears, the grid shows for A and for B (thumbnails decoded),
 *      the viewer pages 1 / 2 -> 2 / 2 and Escape closes.
 *   4. 11 files: the too-many notice, 10 tiles kept.
 *   5. HEIC: Chrome cannot decode it, so the unsupported-format notice shows and nothing is sent.
 *   6. QA screenshots of every state at 1280, 768, 390 and 320 (P1813_SHOT_DIR, default test-results/p1813-shots).
 */
import { test, expect as baseExpect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestMembership, createTestOrganization, deleteTestOrganization, type TestOrganization } from './helpers/test-organization';
import { RUN, ok, purgeChatFor, signIn, type SignedIn } from './helpers/test-chat';

const expect = baseExpect.configure({ timeout: 45_000 });
const HERE = dirname(fileURLToPath(import.meta.url));
const JPEG = join(HERE, 'fixtures/p1813/gps-photo.jpg');
const HEIC = join(HERE, 'fixtures/p1813/photo.heic');
const SHOT_DIR = process.env.P1813_SHOT_DIR ?? 'test-results/p1813-shots';
const WIDTHS = [
  { w: 1280, h: 800 },
  { w: 768, h: 1024 },
  { w: 390, h: 844 },
  { w: 320, h: 700 },
];
const TOO_MANY = 'You can send up to 10 photos at a time.';
const UNSUPPORTED = "This photo's format isn't supported on this device. Try a JPEG or PNG.";

test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

let org: TestOrganization;
let a: TestUser;
let b: TestUser;
let sA: SignedIn;
let dm = '';

test.beforeAll(async () => {
  test.setTimeout(180_000);
  mkdirSync(SHOT_DIR, { recursive: true });
  org = await createTestOrganization({ name: `P1813 Photos Org ${RUN}` });
  a = await createTestUser({ name: `Phototest A ${RUN}` });
  b = await createTestUser({ name: `Phototest B ${RUN}` });
  await createTestMembership(org.id, a.user.id);
  await createTestMembership(org.id, b.user.id);
  sA = await signIn(a);
  dm = await ok<string>(sA.client.rpc('start_dm', { p_other: b.user.id }), 'A starts a 1:1 with B');
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  await purgeChatFor([a?.user.id, b?.user.id].filter(Boolean) as string[], dm ? [dm] : []);
  for (const u of [a, b]) if (u) await deleteTestUser(u.user.id).catch(() => undefined);
  if (org) await deleteTestOrganization(org.id);
});

async function open(page: Page, user: TestUser, width = 1280, height = 800) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });
  await page.setViewportSize({ width, height });
  await page.goto('/');
  await setTestSession(page, user.email);
  await page.goto(`/chats/c/${dm}`);
  await expect(page.getByTestId('conversation')).toBeVisible();
  await expect(page.getByRole('textbox', { name: /^Message / })).toBeVisible();
  return { errors };
}

async function atWidth(page: Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(w);
  expect(page.viewportSize()).toEqual({ width: w, height: h });
  await page.waitForTimeout(250);
}

const composer = (page: Page) => page.getByTestId('composer');
const tiles = (page: Page) => page.getByTestId('staged-photo');
const stage = (page: Page, files: string[]) => page.getByTestId('photo-input').setInputFiles(files);
const shot = (page: Page, state: string, w: number) => page.screenshot({ path: join(SHOT_DIR, `${state}-${w}.png`) });

async function send(page: Page) {
  await composer(page).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(tiles(page)).toHaveCount(0);
}

async function thumbsLoaded(grid: ReturnType<Page['getByTestId']>, n: number) {
  await expect.poll(
    () => grid.locator('img').evaluateAll((els) => (els as HTMLImageElement[]).filter((i) => i.complete && i.naturalWidth > 0).length),
    { timeout: 60_000 },
  ).toBe(n);
}

test('smoke: page loads and has no console errors', async ({ page }) => {
  const { errors } = await open(page, a);
  await expect(composer(page)).toBeVisible();
  expect(errors, 'console errors:\n' + errors.join('\n')).toEqual([]);
});

test('the paperclip opens a menu with Photo and the Clarity item', async ({ page }) => {
  await open(page, a);
  await composer(page).getByRole('button', { name: 'Attach' }).click();
  const menu = page.getByRole('menu', { name: 'Attach' });
  await expect(menu.getByRole('menuitem', { name: 'Photo' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Point, story, canvas or letter' })).toBeVisible();
});

test('two photos with a caption: sent, seen by both, viewer pages', async ({ page, browser }) => {
  await open(page, a);
  await stage(page, [JPEG, JPEG]);
  await expect(tiles(page)).toHaveCount(2);
  await composer(page).getByRole('textbox').fill('Summit!');
  await send(page);

  const grid = page.getByTestId('photo-grid').last();
  await expect(grid.getByRole('button', { name: /^Open photo \d of 2$/ })).toHaveCount(2);
  await thumbsLoaded(grid, 2);

  const ctxB = await browser.newContext();
  try {
    const pageB = await ctxB.newPage();
    await open(pageB, b);
    const gridB = pageB.getByTestId('photo-grid').last();
    await expect(gridB.getByRole('button', { name: /^Open photo \d of 2$/ })).toHaveCount(2);
    await thumbsLoaded(gridB, 2);
    await expect(pageB.getByText('Summit!').first()).toBeVisible();

    await gridB.getByRole('button', { name: 'Open photo 1 of 2' }).click();
    const viewer = pageB.getByTestId('photo-viewer');
    await expect(viewer).toBeVisible();
    await expect(viewer.getByText('1 / 2')).toBeVisible();
    await viewer.getByRole('button', { name: 'Next photo' }).click();
    await expect(viewer.getByText('2 / 2')).toBeVisible();
    await pageB.keyboard.press('Escape');
    await expect(viewer).toBeHidden();
  } finally {
    await ctxB.close();
  }
});

test('11 files: too-many notice, 10 tiles kept', async ({ page }) => {
  await open(page, a);
  await stage(page, Array(11).fill(JPEG));
  await expect(page.getByTestId('staged-photos').getByRole('alert')).toHaveText(TOO_MANY);
  await expect(tiles(page)).toHaveCount(10);
});

test('HEIC: unsupported-format notice, nothing staged or sent', async ({ page }) => {
  await open(page, a);
  const before = await page.getByTestId('photo-grid').count();
  await stage(page, [HEIC]);
  await expect(page.getByTestId('staged-photo').getByText("Can't read")).toBeVisible();
  // The notice shows at once, and a tray holding only an unreadable photo offers no Send.
  await expect(page.getByTestId('staged-photos').getByRole('alert')).toHaveText(UNSUPPORTED);
  await expect(composer(page).getByRole('button', { name: 'Send', exact: true })).toHaveCount(0);
  await expect(tiles(page)).toHaveCount(1);
  expect(await page.getByTestId('photo-grid').count()).toBe(before);
});

test('QA screenshots at 1280, 768, 390 and 320', async ({ page }) => {
  // One single-photo message, so the single layout exists in the conversation.
  await open(page, a);
  await stage(page, [JPEG]);
  await expect(tiles(page)).toHaveCount(1);
  await send(page);
  await expect(page.getByTestId('photo-grid').last().getByRole('button', { name: 'Open photo 1 of 1' })).toBeVisible();
  await thumbsLoaded(page.getByTestId('photo-grid').last(), 1);

  for (const { w, h } of WIDTHS) {
    await open(page, a, w, h);
    await atWidth(page, w, h);

    await composer(page).getByRole('button', { name: 'Attach' }).click();
    await expect(page.getByTestId('attach-menu')).toBeVisible();
    await shot(page, 'attach-menu', w);
    await page.keyboard.press('Escape');

    await stage(page, [JPEG, JPEG]);
    await expect(tiles(page)).toHaveCount(2);
    await composer(page).getByRole('textbox').fill('Summit!');
    await shot(page, 'staged-tray', w);

    await page.reload();
    await expect(page.getByTestId('conversation')).toBeVisible();
    await atWidth(page, w, h);
    const grids = page.getByTestId('photo-grid');
    await expect(grids).toHaveCount(2);
    await thumbsLoaded(grids.first(), 2);
    await thumbsLoaded(grids.last(), 1);
    await shot(page, 'sent-grid', w);

    await grids.first().getByRole('button', { name: 'Open photo 1 of 2' }).click();
    await expect(page.getByTestId('photo-viewer')).toBeVisible();
    const viewerImg = page.getByTestId('photo-viewer').locator('img').first();
    await expect.poll(() => viewerImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    await shot(page, 'viewer', w);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('photo-viewer')).toBeHidden();

    await stage(page, Array(11).fill(JPEG));
    await expect(page.getByTestId('staged-photos').getByRole('alert')).toHaveText(TOO_MANY);
    await shot(page, 'too-many', w);

    await page.reload();
    await expect(page.getByTestId('conversation')).toBeVisible();
    await atWidth(page, w, h);
    await stage(page, [HEIC]);
    await expect(page.getByTestId('staged-photo').getByText("Can't read")).toBeVisible();
    await expect(page.getByTestId('staged-photos').getByRole('alert')).toHaveText(UNSUPPORTED);
    await shot(page, 'heic-notice', w);
  }
});
