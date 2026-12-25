/**
 * P1929: the Archived row's place, alignment and pinning, measured in a real browser at 320, 375 and 1280.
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

for (const [width, height] of [[320, 640], [375, 812], [1280, 800]] as const) {
  test(`${width}px: first in the list, in the rows' columns, pinned while open, back to the top on close`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await setTestSession(page, member.email);
    await page.route('**/rest/v1/rpc/get_my_chats*', (r) =>
      r.request().method() === 'OPTIONS' ? r.continue() : r.fulfill({ json: ROWS, headers: { 'access-control-allow-origin': '*' } }));
    await page.goto('/chats');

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

    await row.click();
    await expect(page.locator(`[data-chat="${uuid(101)}"]`)).toBeVisible();
    await shot(page, `${width}-open`);

    await list.evaluate((el) => { el.scrollTop = 700; });
    await expect.poll(async () => Math.abs((await box(row)).y - (await box(list)).y), 'pinned while the archive scrolls').toBeLessThanOrEqual(1);
    // What is painted at the row's middle is the row, not a chat sliding under it.
    const onTop = await row.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    });
    expect(onTop).toBe(true);
    await page.mouse.move(0, 0);
    await shot(page, `${width}-open-scrolled`);

    // Keyboard: a chat focused from below comes to rest under the pinned row, not behind it.
    const focused = page.locator(`[data-chat="${uuid(103)}"]`);
    await focused.getByRole('button').first().focus();
    const pinned = await box(row);
    expect((await box(focused)).y, 'a focused chat is not hidden').toBeGreaterThanOrEqual(pinned.y + pinned.height - 1);

    await list.evaluate((el) => { el.scrollTop = el.scrollHeight; });
    await expect.poll(async () => (await box(row)).y < (await box(list)).y, 'gone once past the archive').toBe(true);
    await shot(page, `${width}-open-end`);

    await list.evaluate((el) => { el.scrollTop = 700; });
    await row.click();
    await expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
    await expect(firstActive).toBeInViewport();
  });
}
