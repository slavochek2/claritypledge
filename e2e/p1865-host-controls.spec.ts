/**
 * @file p1865-host-controls.spec.ts
 * @description P1865: a meeting host mutes one person, mutes everyone, removes someone and lets them back in, end to end with
 * real signed-in browser contexts on TEST and the deployed call-pass. Two members join through the meeting link and the host
 * admits them (the P1825 path). Screenshots of each state at the spec's widths go to the P1865 scratch folder for the owed
 * browser checks. Chromium's fake devices stand in for cameras and microphones.
 *
 * Opt-in (it spends real call-engine participant-minutes from the shared allowance, about 10 a run):
 *   P1865_LIVE=1 E2E_REQUIRE_FUNCTIONS=1 npx playwright test --project=chromium e2e/p1865-host-controls.spec.ts
 */
// e2e-exclusive: the call allow list is read by every run's call checks, and the call engine is shared.
import { mkdirSync } from 'node:fs';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { RUN, ok, signIn, purgeChatFor, type SignedIn } from './helpers/test-chat';
import { createTestOrganization, createTestMembership, deleteTestOrganization } from './helpers/test-organization';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? '';
const PROD_REF = 'besjtuodziykmjidubzw';

test.use({
  trace: 'off',
  video: 'off',
  screenshot: 'off',
  launchOptions: {
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  },
});
test.describe.configure({ mode: 'serial', retries: 0, timeout: 240_000 });
test.skip(process.env.P1865_LIVE !== '1', 'opt-in: spends real call-engine participant-minutes (P1865_LIVE=1)');

interface Person { u: TestUser; id: string; first: string }

const people: Person[] = [];
let H: Person;
const M: Person[] = [];
let sH: SignedIn;
let conv = '';
let code = '';
let browserRef: Browser;
let pageH: Page;
const pageM: Page[] = [];
const contexts: BrowserContext[] = [];
const guestIds: string[] = [];

async function mk(label: string): Promise<Person> {
  const first = `${label}${RUN}`;
  const u = await createTestUser({ name: `${first} Tester` });
  const p = { u, id: u.user.id, first };
  people.push(p);
  return p;
}

async function openAs(user: TestUser, path: string): Promise<Page> {
  const context = await browserRef.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const page = await context.newPage();
  await setTestSession(page, user.email);
  await page.goto(path);
  return page;
}

async function shot(p: Page, name: string, w: number, h: number) {
  await p.setViewportSize({ width: w, height: h });
  await expect.poll(() => p.evaluate(() => window.innerWidth)).toBe(w);
  await p.waitForTimeout(400);
  const dir = process.env.P1865_SHOTS_DIR ?? test.info().outputPath('p1865-shots');
  mkdirSync(dir, { recursive: true });
  await p.screenshot({ path: `${dir}/${name}-${w}x${h}.png` });
}

/** The floating window's text, read from its own document; null while it is closed. */
function floatingText(p: Page) {
  return p.evaluate(() => {
    const w = (window as unknown as { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window;
    return w ? (w.document.querySelector('[data-testid="floating-call-window"]')?.textContent ?? '') : null;
  });
}

const HOST_MUTED = 'The host muted you. You can unmute yourself.';
const SIZES: Array<[number, number]> = [[1280, 800], [375, 812], [320, 700]];

const row = (name: string) => pageH.getByTestId('call-people-row').filter({ hasText: name });
const confirm = () => pageH.getByTestId('host-confirm');

async function openPeople() {
  if (await pageH.getByTestId('call-people-panel').isVisible()) return;
  await pageH.getByTestId('call-people').click();
  await expect(pageH.getByTestId('call-people-panel')).toBeVisible({ timeout: 10_000 });
}

test.beforeAll(async ({ browser }) => {
  if (!SUPABASE_URL || SUPABASE_URL.includes(PROD_REF) || !isTestProjectUrl(SUPABASE_URL)) {
    throw new Error('p1865: VITE_SUPABASE_URL is not the TEST server; refusing to run');
  }
  browserRef = browser;
  H = await mk('Hosty');
  for (const l of ['Mone', 'Mtwo', 'Mthree']) M.push(await mk(l));
  sH = await signIn(H.u);
  const r = await ok<{ conversation_id: string; code: string }>(sH.client.rpc('circle_create', {}), 'circle_create');
  conv = r.conversation_id;
  code = r.code;
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const { error: e3 } = await supabaseAdmin.from('chat_call_allow').insert(people.map((p) => ({ user_id: p.id })));
  if (e3) throw new Error(`allow: ${e3.message}`);
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  for (const c of contexts) await c.close().catch(() => undefined);
  const ids = people.map((p) => p.id);
  if (conv) {
    await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null);
    await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', conv);
    await purgeChatFor([], [conv]);
  }
  if (ids.length) {
    await supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids);
    await supabaseAdmin.from('chat_conversations').delete().eq('kind', 'circle').in('created_by', ids);
    await purgeChatFor(ids);
  }
  // A guest account is made by the app, not this process: removed as the P1809 test removes its guest.
  for (const id of guestIds) {
    await supabaseAdmin.from('chat_circle_members').delete().eq('profile_id', id);
    await supabaseAdmin.from('clarity_sessions').delete().eq('creator_profile_id', id);
    await supabaseAdmin.auth.admin.deleteUser(id).catch(() => undefined);
  }
  await deleteTestUsers(people.map((p) => p.id)).catch(() => undefined);
});

test('smoke: the host starts the call and two members are admitted into it', async () => {
  pageH = await openAs(H.u, `/chats/c/${conv}`);
  await expect(pageH.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await pageH.getByTestId('chat-call-control').click();
  await expect(pageH.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  for (const i of [0, 1, 2]) {
    pageM[i] = await openAs(M[i].u, `/m/${code}`);
    await pageM[i].getByRole('button', { name: 'Ask to join' }).click();
  }
  await openPeople();
  await expect(pageH.getByTestId('call-waiting-row')).toHaveCount(3, { timeout: 30_000 });
  await pageH.getByTestId('call-waiting-section').getByRole('button', { name: 'Admit all' }).click();
  for (const i of [0, 1, 2]) await expect(pageM[i].getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  for (const i of [0, 1, 2]) await expect(row(M[i].first)).toBeVisible({ timeout: 30_000 });
});

test('the host People panel shows Mute, the menu and Mute all at each width', async () => {
  await openPeople();
  await expect(pageH.getByTestId('host-mute-all')).toBeVisible({ timeout: 15_000 });
  for (const i of [0, 1]) {
    await expect(row(M[i].first).getByTestId('host-mute-one')).toBeVisible({ timeout: 15_000 });
    await expect(row(M[i].first).getByTestId('host-more')).toBeVisible();
  }
  for (const [w, h] of SIZES) {
    await openPeople();
    await shot(pageH, 'host-people-panel', w, h);
    await expect(pageH.getByTestId('host-mute-all')).toBeVisible();
    // Each control at least 40 px high and wholly inside the panel; a long name gives way first.
    const panel = (await pageH.getByTestId('call-people-panel').boundingBox())!;
    const controls = [pageH.getByTestId('host-mute-all'), ...M.flatMap((m) => [row(m.first).getByTestId('host-mute-one'), row(m.first).getByTestId('host-more')])];
    for (const c of controls) {
      const b = (await c.boundingBox())!;
      expect(b.height, `${w}px control height`).toBeGreaterThanOrEqual(40);
      expect(b.x + b.width, `${w}px control inside the panel`).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
    }
  }
  await pageH.setViewportSize({ width: 1280, height: 800 });
});

test('Somebody who is not the host sees none of the controls', async () => {
  const p = pageM[1];
  await p.getByTestId('call-people').click();
  await expect(p.getByTestId('call-people-panel')).toBeVisible({ timeout: 10_000 });
  await expect(p.getByTestId('call-people-row')).toHaveCount(4, { timeout: 20_000 });
  await expect(p.getByTestId('host-mute-all')).toHaveCount(0);
  await expect(p.getByTestId('host-mute-one')).toHaveCount(0);
  await expect(p.getByTestId('host-more')).toHaveCount(0);
  await p.getByTestId('call-people-close').click();
});

test('Mute all: after the question, everyone but the host is muted and told so', async () => {
  await openPeople();
  await pageH.getByTestId('host-mute-all').click();
  await expect(confirm()).toContainText('Mute everyone except you?');
  await confirm().getByRole('button', { name: 'Mute all', exact: true }).click();
  for (const i of [0, 1, 2]) {
    await expect(pageM[i].getByTestId('call-host-muted')).toBeVisible({ timeout: 20_000 });
    await expect(pageM[i].getByTestId('call-host-muted')).toHaveText('The host muted you. You can unmute yourself.');
  }
  await expect(pageH.getByTestId('call-host-muted')).toHaveCount(0);
  for (const [w, h] of SIZES) await shot(pageM[1], 'muted-person', w, h);
  await pageM[1].setViewportSize({ width: 1280, height: 800 });
  // The floating window says it too.
  await pageM[1].getByTestId('call-more').click({ timeout: 15_000 });
  await pageM[1].getByTestId('call-pop-out').click();
  await expect.poll(() => floatingText(pageM[1]), { timeout: 15_000 }).toContain(HOST_MUTED);
});

test('Mute on one person: they unmute themselves, the host mutes just them, and the other is untouched', async () => {
  await pageM[0].getByRole('button', { name: 'Unmute', exact: true }).first().click();
  await expect(pageM[0].getByTestId('call-host-muted')).toHaveCount(0, { timeout: 20_000 });
  await openPeople();
  await expect(row(M[0].first).getByTestId('host-mute-one')).toBeVisible({ timeout: 30_000 });
  await expect(pageH.getByTestId('call-screen').getByRole('img', { name: 'Muted' })).toHaveCount(2, { timeout: 15_000 });
  await row(M[0].first).getByTestId('host-mute-one').click();
  await expect(confirm()).toContainText(`Mute ${M[0].first}`);
  await confirm().getByRole('button', { name: 'Mute', exact: true }).click();
  // The others' view of them shows muted within 3 seconds (the host's list reads the call engine's track state).
  await expect(pageH.getByTestId('call-screen').getByRole('img', { name: 'Muted' })).toHaveCount(3, { timeout: 3_000 });
  await expect(pageM[0].getByTestId('call-host-muted')).toBeVisible({ timeout: 20_000 });
  await expect(pageM[0].getByRole('button', { name: 'Unmute', exact: true }).first()).toBeVisible();
  for (const [w, h] of SIZES) await shot(pageM[0], 'muted-one', w, h);
  await pageM[0].setViewportSize({ width: 1280, height: 800 });
  // The call bar says it too, then back to the call.
  await pageM[0].getByTestId('call-minimise').click();
  await expect(pageM[0].getByTestId('call-bar-host-muted')).toHaveText(HOST_MUTED, { timeout: 10_000 });
  await shot(pageM[0], 'muted-call-bar', 375, 812);
  await pageM[0].setViewportSize({ width: 1280, height: 800 });
  await pageM[0].getByTestId('call-bar-return').click();
  await expect(pageM[0].getByTestId('call-screen')).toBeVisible({ timeout: 15_000 });
});

test('Remove: the person leaves the call, is told only the host can let them back in, and Rejoin is refused while removed', async () => {
  await openPeople();
  await row(M[0].first).getByTestId('host-more').click();
  await pageH.getByRole('menuitem', { name: 'Remove from the call' }).click();
  await expect(confirm()).toContainText(new RegExp(`Remove ${M[0].first}.* from this call[?]`));
  await confirm().getByRole('button', { name: 'Remove', exact: true }).click();
  const p = pageM[0];
  await expect(p.getByText('Only the host can let you back in.').first()).toBeVisible({ timeout: 5_000 });
  const rejoin = p.getByTestId('call-removed-rejoin').or(p.getByTestId('call-bar-removed-rejoin')).first();
  await expect(rejoin).toBeVisible({ timeout: 20_000 });
  for (const [w, h] of SIZES) await shot(p, 'removed-person', w, h);
  await p.setViewportSize({ width: 1280, height: 800 });
  await expect(pageH.getByTestId('host-removed-section')).toContainText(M[0].first, { timeout: 20_000 });
  await expect(row(M[0].first)).toHaveCount(0, { timeout: 30_000 });
  await shot(pageH, 'host-removed-section', 1280, 800);
  // The refusal is the server's own answer to this press, not the notice that was already on screen.
  const answer = p.waitForResponse((r) => r.url().includes('/functions/v1/call-pass') && r.request().method() === 'POST', { timeout: 45_000 });
  await rejoin.click();
  const refusal = await answer;
  expect(refusal.ok(), 'call-pass refused the Rejoin').toBe(false);
  expect(await refusal.text(), 'refused because removed').toContain('removed');
  await expect(p.getByText('Only the host can let you back in.').first()).toBeVisible({ timeout: 15_000 });
  await expect(row(M[0].first)).toHaveCount(0);
  await expect(pageH.getByTestId('host-removed-section')).toContainText(M[0].first);
  // Minimised, the end screen gives way to the meeting's chat, still theirs, and the call bar keeps the reason and Rejoin.
  await p.getByTestId('call-minimise').click();
  await expect(p.getByTestId('call-bar-end-message')).toContainText('Only the host can let you back in.', { timeout: 15_000 });
  await expect(p.getByRole('textbox', { name: /^Message / })).toBeVisible({ timeout: 15_000 });
  await expect(p.getByTestId('call-bar-removed-rejoin')).toBeVisible({ timeout: 15_000 });
  await shot(p, 'removed-call-bar', 375, 812);
  await p.setViewportSize({ width: 1280, height: 800 });
});

test('Let back in: the removed person can rejoin the running call', async () => {
  await openPeople();
  await pageH.getByTestId('host-removed-row').filter({ hasText: M[0].first }).getByRole('button', { name: 'Let back in' }).click();
  await expect(pageH.getByTestId('host-removed-row')).toHaveCount(0, { timeout: 20_000 });
  const p = pageM[0];
  const rejoin = p.getByTestId('call-removed-rejoin').or(p.getByTestId('call-bar-removed-rejoin')).first();
  await expect(rejoin).toBeVisible({ timeout: 20_000 });
  await rejoin.click();
  await expect(row(M[0].first)).toBeVisible({ timeout: 45_000 });
});

test('A removed guest is out of the meeting, can ask to join again, and the host can admit them', async () => {
  const context = await browserRef.newContext({ viewport: { width: 1280, height: 800 }, permissions: ['microphone', 'camera'] });
  contexts.push(context);
  const g = await context.newPage();
  await g.goto(`/m/${code}`);
  await g.getByRole('button', { name: 'Continue as guest' }).click({ timeout: 30_000 });
  const guestName = `Gast${RUN}`;
  await g.getByPlaceholder('Enter your name').fill(guestName);
  await g.getByRole('button', { name: 'Ask to join' }).click();
  await expect(g.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 30_000 });
  const guestId = await g.evaluate(() => {
    const k = Object.keys(localStorage).find((x) => x.endsWith('-auth-token'));
    return k ? (JSON.parse(localStorage.getItem(k)!) as { user: { id: string } }).user.id : '';
  });
  expect(guestId).not.toBe('');
  guestIds.push(guestId);
  const admit = async () => {
    await openPeople();
    const w = pageH.getByTestId('call-waiting-row').filter({ hasText: guestName });
    await w.getByRole('button', { name: 'Admit', exact: true }).click({ timeout: 30_000 });
    await expect(g.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
    await expect(row(guestName)).toBeVisible({ timeout: 30_000 });
  };
  await admit();
  await row(guestName).getByTestId('host-more').click();
  await pageH.getByRole('menuitem', { name: 'Remove from the call' }).click();
  await expect(confirm()).toContainText(new RegExp(`Remove ${guestName}.* from this meeting[?] They can ask to join again.`));
  await confirm().getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(row(guestName)).toHaveCount(0, { timeout: 30_000 });
  for (const [w, h] of SIZES) await shot(g, 'removed-guest', w, h);
  await g.setViewportSize({ width: 1280, height: 800 });
  await expect(g.getByText('You were removed from the call.').first()).toBeVisible({ timeout: 15_000 });
  // Spec D5: out of the meeting, they ask again through the link.
  await g.goto(`/m/${code}`);
  const cont = g.getByRole('button', { name: 'Continue as guest' });
  const ask = g.getByRole('button', { name: 'Ask to join' });
  await expect(cont.or(ask).first()).toBeVisible({ timeout: 30_000 });
  await g.waitForLoadState('networkidle');
  await expect(cont.or(ask).first()).toBeVisible();
  if (await cont.isVisible()) {
    await cont.click();
    await g.getByPlaceholder('Enter your name').fill(guestName);
  }
  await ask.click();
  await expect(g.getByText('Please wait until a meeting host brings you into the call')).toBeVisible({ timeout: 30_000 });
  await admit();
  await g.getByTestId('chat-call-leave').click();
  await expect(g.getByTestId('call-screen')).toHaveAttribute('data-mode', 'left', { timeout: 20_000 });
});

test('A person removed from a call can join the next call in the same chat', async () => {
  test.setTimeout(600_000); // an emptied call closes on the call engine's empty-room timeout
  await openPeople();
  await row(M[0].first).getByTestId('host-more').click();
  await pageH.getByRole('menuitem', { name: 'Remove from the call' }).click();
  await confirm().getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(pageM[0].getByText('Only the host can let you back in.').first()).toBeVisible({ timeout: 15_000 });
  // Everyone else leaves, so this call ends.
  for (const p of [pageH, pageM[1], pageM[2]]) {
    if (!(await p.getByTestId('call-screen').isVisible())) await p.getByTestId('call-bar-return').click({ timeout: 15_000 });
    await p.getByTestId('chat-call-leave').click();
  }
  await expect.poll(async () => {
    const { data } = await supabaseAdmin.from('chat_calls').select('id').eq('conversation_id', conv).is('ended_at', null);
    return data?.length ?? -1;
  }, { timeout: 420_000, intervals: [5_000] }).toBe(0);
  const p = pageM[0];
  await p.goto(`/chats/c/${conv}`);
  await expect(p.getByTestId('chat-call-control')).toBeVisible({ timeout: 30_000 });
  await p.getByTestId('chat-call-control').click();
  await expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  await expect(p.getByTestId('call-top-row')).toBeVisible({ timeout: 30_000 });
  await p.waitForTimeout(5_000);
  await expect(p.getByText('Only the host can let you back in.')).toHaveCount(0);
  await p.getByTestId('chat-call-leave').click();
  await expect(p.getByTestId('call-screen')).toHaveAttribute('data-mode', 'left', { timeout: 20_000 });
});

test('Nobody sees the controls in a one-on-one call', async () => {
  // A direct chat needs a shared organization (the P1711 setup).
  const org = await createTestOrganization({ name: `Host controls org ${RUN}` });
  let dm = '';
  try {
  await createTestMembership(org.id, H.id);
  await createTestMembership(org.id, M[2].id);
  const sA = await signIn(H.u);
  const { data, error } = await sA.client.rpc('start_dm', { p_other: M[2].id });
  if (error) throw new Error(`start_dm: ${error.message}`);
  const r = Array.isArray(data) ? data[0] : data;
  dm = (typeof r === 'string' ? r : r.id ?? r.conversation_id) as string;
  const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', dm);
  if (e2) throw new Error(`switch on: ${e2.message}`);
  const pages = [await openAs(H.u, `/chats/c/${dm}`), await openAs(M[2].u, `/chats/c/${dm}`)];
  for (const p of pages) {
    await p.getByTestId('chat-call-control').click({ timeout: 30_000 });
    await expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
  }
  for (const p of pages) {
    await expect(p.getByTestId('call-screen').getByTestId('call-tile-name')).toHaveCount(2, { timeout: 45_000 });
    await p.getByTestId('call-people').click();
    await expect(p.getByTestId('call-people-panel')).toBeVisible({ timeout: 10_000 });
    await expect(p.getByTestId('call-people-row')).toHaveCount(2, { timeout: 20_000 });
    await p.waitForTimeout(3_000);
    for (const id of ['host-mute-all', 'host-mute-one', 'host-more']) await expect(p.getByTestId(id)).toHaveCount(0);
  }
  // Each leaves (one leaving does not end the call for the other: their chat still says the call is on). Out of the
  // call, the screen reads "left" or "ended", or is closed; none of those has a Leave button.
  for (const p of pages) {
    await p.getByTestId('chat-call-leave').click();
    await expect(p.getByTestId('chat-call-leave')).toHaveCount(0, { timeout: 20_000 });
  }
  } finally {
    try {
      if (dm) {
        const ended = await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', dm).is('ended_at', null);
        if (ended.error) console.error(`[cleanup] end the one-on-one call: ${ended.error.message}`);
        const gone = await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', dm);
        // A call row left behind would lose its chat link when the chat goes, so then the chat stays and says so.
        if (gone.error) console.error(`[cleanup] delete the one-on-one call: ${gone.error.message}; chat ${dm} kept so the call can still be found`);
        else await purgeChatFor([], [dm]);
      }
    } finally {
      await deleteTestOrganization(org.id);
    }
  }
});

test('An event call: the removed person sees why on the event page and stays registered', async () => {
  test.setTimeout(300_000);
  const P = M[1];
  const slug = `p1865-event-${RUN}-${Math.random().toString(36).slice(2, 7)}`;
  const { data: ev, error: evErr } = await supabaseAdmin.from('events').insert({
    slug,
    title: `P1865 host controls ${RUN}`,
    description: 'P1865 host controls E2E',
    datetime: new Date().toISOString(),
    duration_minutes: 90,
    location: 'Online on Clarity Pledge',
    meeting_mode: 'online_cp',
    host_id: H.id,
    preparation_enabled: false,
  }).select('id').single();
  if (evErr || !ev) throw new Error(`event insert: ${evErr?.message}`);
  const eventId = ev.id as string;
  let evConv = '';
  try {
    const { error: rsvpErr } = await supabaseAdmin.from('event_rsvps').insert([{ event_id: eventId, profile_id: H.id }, { event_id: eventId, profile_id: P.id }]);
    if (rsvpErr) throw new Error(`rsvp: ${rsvpErr.message}`);
    const { data: chats, error: chatsErr } = await sH.client.rpc('get_my_chats');
    if (chatsErr) throw new Error(`get_my_chats: ${chatsErr.message}`);
    const evChat = (chats as { conversation_id: string; event_id: string | null }[]).find((c) => c.event_id === eventId);
    if (!evChat) throw new Error('event chat not found');
    evConv = evChat.conversation_id;
    const { error: e2 } = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', evConv);
    if (e2) throw new Error(`switch on: ${e2.message}`);

    const h = await openAs(H.u, `/events/${slug}/room`);
    await h.getByTestId('meeting-join').click({ timeout: 45_000 });
    await expect(h.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });
    const p = await openAs(P.u, `/events/${slug}/room`);
    await p.getByTestId('meeting-join').click({ timeout: 45_000 });
    await expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 45_000 });

    await h.getByTestId('call-people').click();
    const r = h.getByTestId('call-people-row').filter({ hasText: P.first });
    await r.getByTestId('host-more').click({ timeout: 30_000 });
    await h.getByRole('menuitem', { name: 'Remove from the call' }).click();
    await expect(h.getByTestId('host-confirm')).toContainText('Their event registration stays.');
    await h.getByTestId('host-confirm').getByRole('button', { name: 'Remove', exact: true }).click();

    await expect(p.getByText('Only the host can let you back in.').first()).toBeVisible({ timeout: 15_000 });
    // Back on the event page itself, it still says why.
    // On the event's meeting page and out of the call (no Leave): the removed screen with the reason and Rejoin.
    await expect(p).toHaveURL(new RegExp(`/events/${slug}/room$`));
    await expect(p.getByTestId('chat-call-leave')).toHaveCount(0, { timeout: 15_000 });
    await expect(p.getByRole('button', { name: 'Rejoin', exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(p.getByText('Only the host can let you back in.').first()).toBeVisible({ timeout: 15_000 });
    for (const [w, hgt] of SIZES) await shot(p, 'removed-event-page', w, hgt);
    const { data: still } = await supabaseAdmin.from('event_rsvps').select('profile_id').eq('event_id', eventId).eq('profile_id', P.id);
    expect(still?.length, 'the removed person is still registered').toBe(1);
    await h.getByTestId('chat-call-leave').click().catch(() => undefined);
  } finally {
    let keepEvent = false;
    try {
      if (evConv) {
        const ended = await supabaseAdmin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', evConv).is('ended_at', null);
        if (ended.error) console.error(`[cleanup] end the event call: ${ended.error.message}`);
        const gone = await supabaseAdmin.from('chat_calls').delete().eq('conversation_id', evConv);
        // A call row left behind would lose its chat link when the chat goes, so then the chat stays and says so.
        keepEvent = Boolean(gone.error);
        if (gone.error) console.error(`[cleanup] delete the event call: ${gone.error.message}; event ${eventId} and chat ${evConv} kept so the call can still be found`);
        else await purgeChatFor([], [evConv]);
      }
    } finally {
      if (!keepEvent) {
        const ev = await supabaseAdmin.from('events').delete().eq('id', eventId);
        if (ev.error) console.error(`[cleanup] delete the event: ${ev.error.message}`);
      }
    }
  }
});
