/**
 * P1929: the Archived row's place and alignment, and the Archived page it opens, in a real browser at 320, 375 and 1280.
 * A real signed-in member; only the chat list's answer is replaced (20 archived chats and 12 active ones), so
 * nothing is written to the test database beyond the member.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { purgeChatFor } from './helpers/test-chat';

const SHOT_DIR = process.env.P1929_SHOT_DIR ?? '';
let member: TestUser;

test.beforeAll(async () => {
  member = await createTestUser({ name: 'P1929 Member' });
});
test.afterAll(async () => {
  if (!member) return;
  await purgeChatFor([member.id]);
  await deleteTestUser(member.id);
});

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const chatRow = (n: number, name: string, archived: boolean) => ({
  conversation_id: uuid(n), kind: 'dm', title: null, other_id: uuid(1000 + n), other_name: name, other_slug: null, other_avatar_url: null,
  other_avatar_color: '#2563eb', other_deleted: false, org_id: null, org_slug: null, org_name: null, event_id: null, event_slug: null,
  event_title: null, event_datetime: null, owner_first_name: null, last_message_id: uuid(2000 + n), last_author_id: uuid(1000 + n),
  last_author_name: name, last_body: 'See you there', last_message_kind: 'message', last_message_deleted: false,
  last_message_at: new Date(Date.now() - n * 60_000).toISOString(), unread_count: n === 1 ? 3 : 0, manual_unread: false, archived,
  last_read_at: null, is_partner: false, members_since: null, can_send: true, blocked_by_me: false,
});
const ROWS = [
  ...Array.from({ length: 12 }, (_, i) => chatRow(i + 1, `Active ${i + 1}`, false)),
  ...Array.from({ length: 20 }, (_, i) => chatRow(i + 101, `Stored ${i + 1}`, true)),
];

const box = async (l: Locator) => {
  const b = await l.boundingBox();
  if (!b) throw new Error('not on screen');
  return b;
};
const shot = async (page: Page, name: string) => {
  if (SHOT_DIR) await page.screenshot({ path: `${SHOT_DIR}/${name}.png` });
};

const openChats = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height });
  await setTestSession(page, member.email);
  await page.route('**/rest/v1/rpc/get_my_chats*', (r) =>
    r.request().method() === 'OPTIONS' ? r.continue() : r.fulfill({ json: ROWS, headers: { 'access-control-allow-origin': '*' } }));
  await page.goto('/chats');
};

for (const [width, height] of [[320, 640], [375, 812], [1280, 800]] as const) {
  test(`${width}px: first in the list, in the rows' columns; opens the Archived page, and Back walks chat, Archived, Chats`, async ({ page }) => {
    await openChats(page, width, height);

    const row = page.getByRole('button', { name: 'Archived (20)' });
    const list = page.getByTestId('chat-list-scroll');
    const firstActive = page.locator(`[data-chat="${uuid(1)}"]`);
    await expect(row).toBeVisible({ timeout: 20_000 });
    await expect(firstActive).toBeVisible();
    await shot(page, `${width}-closed`);

    const r = await box(row);
    const a = await box(firstActive);
    expect(Math.abs(r.y - (await box(list)).y), 'first in the list').toBeLessThanOrEqual(1);
    expect(Math.abs(a.y - (r.y + r.height)), 'the first chat follows it').toBeLessThanOrEqual(1);
    expect(r.height).toBeGreaterThanOrEqual(44);
    expect(r.height).toBeLessThan(a.height);

    const icon = await box(row.locator('svg').first());
    const avatar = await box(firstActive.getByRole('button').first().locator('> *').first());
    expect(Math.abs(icon.x + icon.width / 2 - (avatar.x + avatar.width / 2)), 'icon centred on the avatars').toBeLessThanOrEqual(1);
    const label = await box(row.getByText('Archived', { exact: true }));
    const name = await box(firstActive.getByTestId('row-title'));
    expect(Math.abs(label.x - name.x), 'word above the names').toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'no sideways scroll').toBeLessThanOrEqual(0);

    const heading = page.getByRole('heading', { name: 'Archived' });
    const stored = page.getByRole('list', { name: 'Archived chats' }).locator('[data-chat]');
    const back = page.getByRole('button', { name: 'Back to chats' });
    await row.click();
    await expect(page).toHaveURL(/\/chats\/archived$/);
    await expect(heading).toBeVisible();
    await expect(stored).toHaveCount(20);
    await expect(firstActive).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'no sideways scroll').toBeLessThanOrEqual(0);
    await page.mouse.move(0, 0);
    await shot(page, `${width}-archive`);

    // The last archived chat can be reached, and the way back stays on screen.
    const scroller = page.getByTestId('archived-scroll');
    await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect(stored.last()).toBeInViewport({ ratio: 1 });
    await expect(back).toBeInViewport({ ratio: 1 });
    const scrolled = await scroller.evaluate((el) => el.scrollTop);
    expect(scrolled).toBeGreaterThan(0);
    await shot(page, `${width}-archive-end`);

    // An archived chat, then the browser's (the phone's) own Back twice.
    await stored.last().getByRole('button').first().click();
    await expect(page).toHaveURL(/\/chats\/c\//);
    if (width >= 1024) await expect(heading, 'the archive stays beside the chat').toBeVisible();
    else await expect(heading).toBeHidden();
    await expect(page.getByTestId('no-chat-selected'), 'the chat itself is open').toHaveCount(0);
    await shot(page, `${width}-archived-chat`);
    await page.goBack();
    await expect(page).toHaveURL(/\/chats\/archived$/);
    await expect(heading).toBeVisible();
    expect(await scroller.evaluate((el) => el.scrollTop), 'back where the person was in the archive').toBe(scrolled);
    await page.goBack();
    await expect(page).toHaveURL(/\/chats$/);
    await expect(firstActive).toBeVisible();

    if (width >= 1024) {
      // Beside an open chat the archive opens in the column and the chat stays open.
      await firstActive.getByRole('button').first().click();
      const open = new RegExp(`/chats/c/${uuid(1)}$`);
      await expect(page).toHaveURL(open);
      await row.click();
      await expect(heading).toBeVisible();
      await expect(page).toHaveURL(open);
      await shot(page, `${width}-archive-beside-chat`);
      await back.click();
      await expect(firstActive).toBeVisible();
      await expect(page).toHaveURL(open);
    }
  });
}

for (const [width, height] of [[320, 640], [375, 812], [1280, 800]] as const) {
  test(`${width}px: a double press on the row opens the Archived page, not a chat in it`, async ({ page }) => {
    await openChats(page, width, height);
    const row = page.getByRole('button', { name: 'Archived (20)' });
    await expect(row).toBeVisible({ timeout: 20_000 });
    // The lower part of the row, where the page's first chat comes to stand.
    const r = await box(row);
    const at = [r.x + r.width / 2, r.y + r.height - 4] as const;
    await page.mouse.click(...at);
    await page.waitForTimeout(150); // a person's gap: the page is already there when the second press lands
    await page.mouse.click(...at, { clickCount: 2 });
    await expect(page.getByRole('heading', { name: 'Archived' })).toBeVisible();
    await page.waitForTimeout(500); // a chat opened by the second press would have taken the address by now
    await expect(page).toHaveURL(/\/chats\/archived$/);
    // A press after that opens a chat as usual.
    await page.locator(`[data-chat="${uuid(101)}"]`).getByRole('button').first().click();
    await expect(page).toHaveURL(new RegExp(`/chats/c/${uuid(101)}$`));
  });
}
