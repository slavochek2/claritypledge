/**
 * @file p1521-chat-mentions.spec.ts
 * @description P1521 in the real UI on the test project, two people: one tags the other in a group chat and inside a thread; the other gets the
 * @ marker, the tinted message and the chip, and the marker goes when the right place is opened. The database rules are in
 * scripts/test-p1521-chat-mentions.sql.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect as baseExpect, type Browser, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestMembership, createTestOrganization, deleteTestOrganization, type TestOrganization } from './helpers/test-organization';
import { supabaseAdmin } from './helpers/supabase-admin';
import { adminConversation, ok, purgeChatFor, signIn, type Row, type SignedIn } from './helpers/test-chat';

const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
const expect = baseExpect.configure({ timeout: 30_000 });
const PHOTO = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/p1813/gps-photo.jpg');
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`) });

test.describe.configure({ mode: 'serial' });
test.setTimeout(150_000);

let a: TestUser, b: TestUser, org: TestOrganization, sA: SignedIn, channel: string;
let anna: Page, bob: Page;
const bobName = `Bob Longername ${RUN}`;

async function openAs(browser: Browser, user: TestUser): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await setTestSession(page, user.email);
  return page;
}
const row = (page: Page) => page.locator(`[data-chat="${channel}"]`);
const composer = (page: Page, where: 'conversation' | 'thread-panel') => page.getByTestId(where).getByRole('textbox');

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  org = await createTestOrganization({ name: `P1521 Mentions ${RUN}` });
  a = await createTestUser({ name: `Anna ${RUN}` });
  b = await createTestUser({ name: bobName });
  await createTestMembership(org.id, a.user.id);
  await createTestMembership(org.id, b.user.id);
  sA = await signIn(a);
  await ok(sA.client.rpc('get_my_chats'), 'get_my_chats');
  channel = await adminConversation('group', { org_id: org.id });
  anna = await openAs(browser, a);
  bob = await openAs(browser, b);
});

test.afterAll(async () => {
  test.setTimeout(120_000);
  await anna?.context().close();
  await bob?.context().close();
  await purgeChatFor([a.user.id, b.user.id]);
  await deleteTestUser(a.user.id).catch(() => {});
  await deleteTestUser(b.user.id).catch(() => {});
  await deleteTestOrganization(org.id);
});

test('a tag in the chat: pick, send, marker, tint, chip, read', async () => {
  await bob.goto('/chats');
  await expect(row(bob)).toBeVisible();
  await anna.goto(`/chats/c/${channel}`);
  const field = composer(anna, 'conversation');
  await field.click();
  await field.pressSequentially('Can you drive, @long');
  await expect(anna.getByTestId('mention-picker').getByRole('option')).toHaveCount(1);
  for (const width of [1280, 375, 320]) {
    await anna.setViewportSize({ width, height: 700 });
    await shot(anna, `picker-${width}`);
  }
  await anna.setViewportSize({ width: 1280, height: 800 });
  await field.press('Enter');
  await expect(field).toHaveValue(`Can you drive, @${bobName} `);
  await field.pressSequentially('on Sunday?');
  await field.press('Enter');
  await expect(anna.getByTestId('mention-chip')).toHaveText(`@${bobName}`);
  await expect(anna.getByTestId('conversation')).not.toContainText('<@');

  await expect(row(bob).getByTestId('mention-badge')).toBeVisible();
  await shot(bob, 'list-1280');
  await bob.setViewportSize({ width: 320, height: 700 });
  await shot(bob, 'list-320');
  await row(bob).getByRole('button').first().click();
  const chip = bob.getByTestId('mention-chip');
  await expect(chip).toHaveAttribute('href', /\S+/);
  await shot(bob, 'message-320');
  await bob.setViewportSize({ width: 375, height: 700 });
  await shot(bob, 'message-375');
  expect(await bob.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await bob.setViewportSize({ width: 1280, height: 800 });
  await shot(bob, 'message-1280');
  await expect(row(bob).getByTestId('mention-badge')).toHaveCount(0);
  // Seen on the server, not only hidden here.
  await expect
    .poll(async () => (await supabaseAdmin.from('chat_mentions').select('seen_at').eq('profile_id', b.user.id)).data?.map((r) => !!r.seen_at))
    .toEqual([true]);
});

test('a tag inside a thread: the marker stays until the thread is opened, and the row leads there', async () => {
  const root = await ok<Row>(sA.client.rpc('send_chat_message', { p_conversation: channel, p_body: `Route ${RUN}` }), 'root');
  await anna.goto(`/chats/c/${channel}/t/${root.id}`);
  const field = composer(anna, 'thread-panel');
  await field.click();
  await field.pressSequentially('@bob');
  await anna.getByTestId('mention-picker').getByRole('option').first().click();
  await field.pressSequentially('see here');
  await expect(field).toHaveValue(`@${bobName} see here`); // typed right after the pick, in order
  await field.press('Enter');
  await expect(anna.getByTestId('thread-panel').getByTestId('mention-chip')).toBeVisible();

  // Bob has the chat open and reads it: the thread's tag stays marked.
  await bob.goto(`/chats/c/${channel}`);
  await expect(row(bob).getByTestId('mention-badge')).toBeVisible();
  await bob.waitForTimeout(4_000);
  await expect(row(bob).getByTestId('mention-badge')).toBeVisible();

  await bob.goto('/chats');
  await expect(row(bob).getByTestId('mention-badge')).toBeVisible();
  await row(bob).getByRole('button').first().click();
  await expect(bob.getByTestId('thread-panel').getByTestId('mention-chip')).toBeVisible();
  await expect(bob).toHaveURL(new RegExp(`/t/${root.id}`));
  await bob.waitForTimeout(1_500); // a wrong "not loaded" notice came within a second
  await expect(bob.getByText("That message isn't loaded")).toHaveCount(0);
  await shot(bob, 'thread-1280');
  for (const width of [375, 320]) {
    await bob.setViewportSize({ width, height: 700 });
    await shot(bob, `thread-${width}`);
  }
  await bob.setViewportSize({ width: 1280, height: 800 });
  await expect(row(bob).getByTestId('mention-badge')).toHaveCount(0);
});

test('the edit box keeps the exact tag, and saves taking it out even when the words look the same', async () => {
  const tagged = async () => (await supabaseAdmin.from('chat_messages').select('body, mentions').eq('conversation_id', channel).ilike('body', '%on Sunday?%').single()).data;
  const msg = anna.getByTestId('message').filter({ hasText: 'on Sunday?' }).first();
  await anna.goto(`/chats/c/${channel}`);
  await msg.click({ button: 'right' });
  await anna.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  const box = anna.getByLabel('Edit message');
  await expect(box).toHaveValue(`Can you drive, @${bobName} on Sunday?`);         // names, never tokens
  await box.press('Home');
  await box.pressSequentially('Plain @Bob. ');
  await box.press('Enter');
  await expect.poll(async () => (await tagged())?.mentions).toEqual([{ id: b.user.id, name: bobName, at: 27 }]);
  // Take the tag apart and type the same name back as plain words: the same text, but no tag.
  await msg.click({ button: 'right' });
  await anna.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  const name = `@${bobName}`;
  const at = `Plain @Bob. Can you drive, ${name}`.length;                          // the caret just after the name's last letter
  await box.evaluate((el: HTMLTextAreaElement, p) => el.setSelectionRange(p, p), at);
  await box.press('Backspace');
  await box.pressSequentially(name.slice(-1));
  await expect(box).toHaveValue(`Plain @Bob. Can you drive, ${name} on Sunday?`);
  await box.press('Enter');
  await expect.poll(async () => (await tagged())?.mentions ?? null).toBeNull();
  await expect(anna.getByTestId('mention-chip')).toHaveCount(0);
});

test('editing the name out removes the marker', async () => {
  const m = await ok<Row>(sA.client.rpc('send_chat_message', { p_conversation: channel, p_body: `Hey <@${b.user.id}|x> now` }), 'send');
  expect(m.body).toBe(`Hey @${bobName} now`);
  await bob.goto('/chats');
  await expect(row(bob).getByTestId('mention-badge')).toBeVisible();
  await ok(sA.client.rpc('edit_chat_message', { p_message: m.id, p_body: 'Hey all now' }), 'edit');
  await expect(row(bob).getByTestId('mention-badge')).toHaveCount(0);
});

test('a photo caption can tag someone', async () => {
  await bob.goto('/chats');
  await anna.goto(`/chats/c/${channel}`);
  const field = composer(anna, 'conversation');
  await anna.getByTestId('conversation').getByTestId('photo-input').setInputFiles(PHOTO);
  await expect(anna.getByTestId('staged-photo')).toHaveCount(1);
  await field.click();
  await field.pressSequentially('@long');
  await anna.getByTestId('mention-picker').getByRole('option').first().click();
  await field.pressSequentially('look');
  await anna.getByTestId('conversation').getByRole('button', { name: 'Send', exact: true }).click();
  await expect(anna.getByTestId('staged-photo')).toHaveCount(0);

  await expect(row(bob).getByTestId('mention-badge')).toBeVisible({ timeout: 60_000 });
  await row(bob).getByRole('button').first().click();
  await expect(bob.getByTestId('photo-grid')).toHaveCount(1);
  await expect(bob.getByTestId('mention-chip').last()).toHaveText(`@${bobName}`);
  await expect(bob.getByTestId('conversation')).toContainText(`@${bobName} look`);
});
