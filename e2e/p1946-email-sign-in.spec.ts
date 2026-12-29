/**
 * @file p1946-email-sign-in.spec.ts
 * @description P1946: the button of a "call me back" email, in real Chromium against TEST. Opening its page uses nothing up and rings
 * nobody; "Call now" signs the reader in and rings, with no light screen on the way; a second visit goes straight to the page while
 * signed in, and says that the button was used when not. No email is sent, and nobody accepts the ring. When a link is refused is
 * tested in scripts/test-p1946-request-a-call.sql, part J. Screenshots go to test-results/p1946-shots (git-ignored).
 *
 * Skipped, with the reason in the report, while TEST does not serve call-request-link. E2E_CALL_LINK_LOCAL=1 says that the dev
 * server under test answers that function itself.
 */
import { createHash, randomBytes } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from './helpers/test-user';
import { inFreshBrowser, signedInUserId } from './helpers/email-link';
import { purgeChatFor } from './helpers/test-chat';

const SHOTS = 'test-results/p1946-shots';
test.use({
  trace: 'off',
  video: 'off',
  launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
});
test.describe.configure({ retries: 0, timeout: 120_000 });

let asker: TestUser;
let reader: TestUser;

async function served(): Promise<boolean> {
  if (process.env.E2E_CALL_LINK_LOCAL === '1') return true;
  const { error } = await supabaseAdmin.functions.invoke('call-request-link', { body: {} });
  return (error as { context?: { status?: number } } | null)?.context?.status === 400;
}

test.afterAll(async () => {
  const people = [asker, reader].filter(Boolean);
  if (people.length) await purgeChatFor(people.map((p) => p.user.id));
  for (const p of people) await deleteTestUser(p.user.id);
});

/** What the email job does: the request, its email while it is being sent, and the ticket filed for it. */
async function mailedTicket(): Promise<{ ticket: string; page: string }> {
  const [a, b] = [asker.user.id, reader.user.id].sort();
  const chat = await supabaseAdmin.from('chat_conversations').insert({ kind: 'dm', dm_user_a: a, dm_user_b: b }).select('id').single();
  expect(chat.error).toBeNull();
  const request = await supabaseAdmin.from('chat_messages')
    .insert({ conversation_id: chat.data!.id, author_id: asker.user.id, body: 'Can you call me? Suggested topic: tonight', call_request: true }).select('id').single();
  expect(request.error).toBeNull();
  const mail = await supabaseAdmin.from('message_alert_emails')
    .insert({ profile_id: reader.user.id, cadence: 'call_request', status: 'sending', request_id: request.data!.id }).select('id').single();
  expect(mail.error).toBeNull();
  const ticket = randomBytes(32).toString('base64url');
  const filed = await supabaseAdmin.rpc('chat_call_request_link_add', {
    p_email: mail.data!.id, p_token_hash: createHash('sha256').update(ticket).digest('hex'), p_to: reader.email,
  });
  expect([filed.error, filed.data]).toEqual([null, true]);
  await supabaseAdmin.from('message_alert_emails').update({ status: 'sent' }).eq('id', mail.data!.id);
  return { ticket, page: `/chats/c/${chat.data!.id}/call` };
}

/** The ground colour of every frame from now on: a light one between two dark pages is a white flash. */
async function watchGround(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen = new Set<string>();
    (window as never as { grounds: Set<string> }).grounds = seen;
    const look = () => {
      let el: Element | null = document.elementFromPoint(window.innerWidth / 2, 12);
      while (el && /^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(el).backgroundColor)) el = el.parentElement;
      seen.add(`${el ? getComputedStyle(el).backgroundColor : 'none'} ${window.location.pathname.replace(/[0-9a-f-]{36}/, ':id')}`);
      requestAnimationFrame(look);
    };
    look();
  });
  return () => page.evaluate(() => [...(window as never as { grounds: Set<string> }).grounds]);
}

test('"Call now" on the email\'s page signs the reader in and rings', async ({ browser, baseURL }) => {
  test.skip(!(await served()), 'TEST does not serve call-request-link yet');
  asker = await createTestUser({ name: 'Olga Out' });
  reader = await createTestUser({ name: 'Anna Lee' });
  const { ticket, page: callPage } = await mailedTicket();
  const link = `/auth/call-link?ticket=${ticket}`;
  const used = async () => (await supabaseAdmin.from('chat_call_request_links').select('used_at').eq('profile_id', reader.user.id).single()).data?.used_at ?? null;
  const rings = async () => (await supabaseAdmin.from('chat_calls').select('id', { count: 'exact', head: true }).eq('started_by', reader.user.id)).count;

  await inFreshBrowser(browser, baseURL!, async (page) => {
    await page.goto(link);
    const call = page.getByRole('button', { name: 'Call now' });
    await expect(call).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('heading')).toHaveText('Olga Out invites you to call them back');
    await expect(page.getByTestId('call-link-as')).toHaveText('This signs you in as Anna Lee.');
    for (const [width, height] of [[1280, 800], [375, 640], [320, 568]] as const) {
      await page.setViewportSize({ width, height });
      await expect(call).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole('button', { name: 'Not you? Sign in' })).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${SHOTS}/sign-in-${width}.png` });
    }
    expect([await used(), await rings()], 'opening the page did something').toEqual([null, 0]);

    const grounds = await watchGround(page);
    await call.click();
    await expect(page.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
    const light = (await grounds()).filter((g) => !g.startsWith('rgb(23, 23, 23)') && !g.endsWith('/chats/c/:id'));
    expect(light, 'a light screen on the way').toEqual([]);
    expect(new URL(page.url()).pathname).toBe(callPage.replace(/\/call$/, ''));
    expect(await signedInUserId(page)).toBe(reader.user.id);
    expect(await used()).not.toBeNull();
    await expect.poll(rings, { timeout: 30_000 }).toBe(1);

    // the same email again, still signed in: straight to the page, which rings nobody by itself
    await page.goto(link);
    await expect(page.getByTestId('call-back-now')).toBeVisible({ timeout: 60_000 });
    expect(await rings()).toBe(1);
  });

  await inFreshBrowser(browser, baseURL!, async (page) => {
    await page.goto(link);
    await expect(page.getByTestId('call-link-reason')).toHaveText('This button has already been used. Sign in to continue.', { timeout: 45_000 });
    await page.screenshot({ path: `${SHOTS}/sign-in-used.png` });
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(new RegExp(`/login\\?redirect=${encodeURIComponent(callPage)}`));
  });
});
