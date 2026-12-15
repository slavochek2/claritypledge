/**
 * @file p1853-processing-row.spec.ts
 * @description P1853: the chat's Recording row while the server joins the video, against the real database on TEST: the start
 * of the join is read under the signed-in person's own access, the bar is in the same place after a reload and on a computer
 * whose clock is wrong, and the row fits 320, 375 and 1280 px. Rows are seeded; no call is made and no join runs.
 *
 * Run: npx playwright test --project=chromium e2e/p1853-processing-row.spec.ts
 */
import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { RUN, adminConversation, signIn } from './helpers/test-chat';

// The seeded recording ends as ready, so a second try would start from a different state; the last step waits for the 30 s check.
test.describe.configure({ retries: 0, timeout: 150_000 });

const MIN = 60_000;
let A: TestUser;
let org: TestOrganization | undefined;
let conv = '';
const recId = randomUUID();

const must = async (what: string, p: PromiseLike<{ error: { message: string } | null }>) => {
  const { error } = await p;
  if (error) throw new Error(`${what}: ${error.message}`);
};
const iso = (ago: number) => new Date(Date.now() - ago).toISOString();
const bar = (p: Page) => p.getByTestId('call-recording-processing-bar');
const percent = async (p: Page) => Number(await bar(p).getAttribute('aria-valuenow'));

test.beforeAll(async () => {
  if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL ?? '')) throw new Error('p1853: not the TEST server; refusing to run');
  A = await createTestUser({ name: `Proc ${RUN}` });
  org = await createTestOrganization({ name: `Processing org ${RUN}` });
  await createTestMembership(org.id, A.user.id);
  const sa = await signIn(A);
  await must('get_my_chats', sa.client.rpc('get_my_chats'));
  conv = await adminConversation('group', { org_id: org.id });
  const callId = randomUUID();
  // A 10 min recording of one device: predicted 12.5 min. The join began 5 min ago, so the bar is at 36%.
  await must('call', supabaseAdmin.from('chat_calls').insert({ id: callId, conversation_id: conv, started_at: iso(20 * MIN), ends_at: iso(-40 * MIN), ended_at: iso(8 * MIN), end_reason: 'empty' }));
  await must('recording', supabaseAdmin.from('call_recordings').insert({
    id: recId, conversation_id: conv, call_id: callId, started_by: A.user.id, started_at: iso(18 * MIN), stopped_at: iso(8 * MIN),
    expires_at: iso(-24 * 60 * MIN), combine_state: 'running', combined_at: iso(5 * MIN), combine_attempts: 1,
  }));
  await must('person', supabaseAdmin.from('call_recording_people').insert({ recording_id: recId, user_id: A.user.id }));
  await must('device', supabaseAdmin.from('call_recording_devices').insert({ recording_id: recId, user_id: A.user.id, device_id: 'p1853-device', container: 'webm', finished_at: iso(7 * MIN) }));
  await must('span', supabaseAdmin.from('call_recording_spans').insert({ recording_id: recId, user_id: A.user.id, device_id: 'p1853-device', track: 'av', span: 0, started_server: iso(18 * MIN) }));
  await must('call line', supabaseAdmin.from('chat_messages').insert({ conversation_id: conv, author_id: null, system_kind: 'call', body: JSON.stringify({ o: 'ended', s: 600, v: true, c: callId }) }));
});

test.afterAll(async () => {
  if (conv) await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
  if (org) {
    await supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id);
    await supabaseAdmin.from('organization').delete().eq('id', org.id);
  }
  if (A) await deleteTestUser(A.user.id).catch(() => undefined);
});

test('the bar runs from the stored start, the same after a reload and with a wrong clock, then becomes Download', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  await setTestSession(page, A.user.email);
  await page.goto(`/chats/c/${conv}`);
  await expect(page.getByTestId('call-recording-processing')).toHaveText('Processing video', { timeout: 30_000 });
  await expect(bar(page)).toBeVisible({ timeout: 15_000 });
  const first = await percent(page);
  expect(first).toBeGreaterThanOrEqual(36);
  expect(first).toBeLessThanOrEqual(50);
  await expect(page.getByTestId('call-recording-time-left')).toHaveText(/^about [5-8] min left$/);

  const at = Date.now();
  await page.reload();
  await expect(bar(page)).toBeVisible({ timeout: 30_000 });
  // The bar itself grows 7.2 points a minute; what the reload adds must stay within 2.
  expect(Math.abs((await percent(page)) - first - (7.2 * (Date.now() - at)) / MIN)).toBeLessThanOrEqual(2);

  for (const width of [320, 375, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(bar(page)).toBeVisible();
    const row = await page.getByTestId('call-recording-entry').boundingBox();
    const left = await page.getByTestId('call-recording-time-left').boundingBox();
    expect(row && left && row.x >= 0 && left.x + left.width <= row.x + row.width && row.x + row.width <= width, `fits ${width}`).toBeTruthy();
    await page.screenshot({ path: `test-results/p1853/row-${width}.png` });
  }

  // A computer 3 minutes ahead (a session still valid) sees the same place.
  const ahead = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ahead.addInitScript(() => { const now = Date.now.bind(Date); Date.now = () => now() + 180_000; });
  const other = await ahead.newPage();
  await setTestSession(other, A.user.email);
  await other.goto(`/chats/c/${conv}`);
  await expect(bar(other)).toBeVisible({ timeout: 30_000 });
  const here = first + (7.2 * (Date.now() - at)) / MIN;
  expect(Math.abs((await percent(other)) - here)).toBeLessThanOrEqual(3);
  await ahead.close();

  await must('finish', supabaseAdmin.from('call_recordings').update({ combine_state: 'done', outputs: [{ kind: 'combined', object: 'p1853/none.mp4', bytes: 1_000_000 }] }).eq('id', recId));
  await expect(page.getByTestId('call-recording-download')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('call-recording-processing')).toHaveCount(0);
  await context.close();
});
