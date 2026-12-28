/**
 * @file p1943-locked-call.spec.ts
 * @description P1943 on a REAL locked phone, with a person holding it: Accept (voice), Decline (video), the caller gives
 * up, nobody answers. OPT-IN and manual: the test app is installed, open and signed out, the phone unlocked at the start.
 * The person locks it when told, accepts the first call and unlocks, locks it again, declines the second, touches nothing after.
 *
 *   P1943_CALLS picks the calls (default 1,2,3,4); 3 and 4 need nobody at the phone. A missed 1 or 2 rings up to three times.
 *   P1943_PHONE=<adb serial> P1943_SHOTS=<folder> P1648_SMOKE_URL=https://app-test.claritypledge.com \
 *     npx playwright test --project=chromium e2e/p1943-locked-call.spec.ts
 */
// e2e-exclusive: the allow list and call rows are read by every run's call checks, and the call engine is shared.
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, TEST_PASSWORD, type TestUser } from './helpers/test-user';
import { isTestProjectUrl } from './helpers/e2e-namespace';
import { createTestOrganization, createTestMembership, type TestOrganization } from './helpers/test-organization';
import { anonClient, signIn, sleep, RUN } from './helpers/test-chat';

const PHONE = process.env.P1943_PHONE ?? '';
const SHOTS = process.env.P1943_SHOTS ?? 'test-results/p1943';
const CALLS = (process.env.P1943_CALLS ?? '1,2,3,4').split(',');
const APP = 'https://app-test.claritypledge.com';
const PKG = 'com.claritypledge.app.test';
const PORT = 9343;
const ADB = '/opt/homebrew/share/android-commandlinetools/platform-tools/adb';
const adb = (...a: string[]) => execFileSync(ADB, ['-s', PHONE, ...a], { encoding: 'utf8', timeout: 20_000 });
const windows = () => adb('shell', 'dumpsys window');
const locked = () => /isKeyguardShowing=true/.test(windows());
const ringing = () => /mCurrentFocus=.*com\.claritypledge\.app\.test\/com\.claritypledge\.app\.IncomingCallActivity/.test(windows());
const say = (s: string) => console.log(`[P1943 ${new Date().toTimeString().slice(0, 8)}] ${s}`);

test.use({ trace: 'off', video: 'off', screenshot: 'off', launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });

async function until(what: string, check: () => boolean, ms: number) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await sleep(400); }
  throw new Error(`not seen in ${ms / 1000} s: ${what}`);
}

/** The test app's page on the phone. Closed again after use: an attached debugger keeps the screen on. */
async function withPhonePage<T>(work: (p: Page) => Promise<T>): Promise<T> {
  // Behind the lock Android puts the app to sleep and its page stops answering: wake the screen and bring it back first.
  adb('shell', 'input keyevent KEYCODE_WAKEUP');
  adb('shell', `am start -n ${PKG}/com.claritypledge.app.MainActivity`);
  await sleep(3000);
  const pid = adb('shell', `pidof -s ${PKG}`).trim();
  if (!pid) throw new Error('the test app is not running');
  adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  try {
    const wv = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`, { timeout: 12_000 });
    try {
      const page = wv.contexts()[0]!.pages().find((p) => p.url().startsWith(APP));
      if (!page) throw new Error('the test app shows no page');
      return await work(page);
    } finally {
      await wv.close();
    }
  } finally {
    adb('forward', '--remove', `tcp:${PORT}`);
  }
}

test('a locked phone: accept, decline, given up, unanswered', async ({ browser }) => {
  test.skip(!PHONE, 'opt-in: P1943_PHONE');
  test.setTimeout(900_000);
  if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL ?? '')) throw new Error('not the TEST server; refusing to run');
  fs.mkdirSync(SHOTS, { recursive: true });
  const people: TestUser[] = [];
  let org: TestOrganization | undefined;
  let dm = '';
  let signedIn = false;
  let ctx: BrowserContext | undefined;
  try {
    const caller = await createTestUser({ name: 'Ana Lima' });
    people.push(caller);
    const holder = await createTestUser({ name: `Phone Example ${RUN}` });
    people.push(holder);
    org = await createTestOrganization({ name: `P1943 org ${RUN}` });
    for (const u of people) await createTestMembership(org.id, u.user.id);
    const { data, error } = await (await signIn(caller)).client.rpc('start_dm', { p_other: holder.user.id });
    if (error || !data) throw new Error(`start_dm: ${error?.message}`);
    const row = data as string | { id?: string; conversation_id?: string };
    dm = (typeof row === 'string' ? row : row.id ?? row.conversation_id)!;
    const on = await supabaseAdmin.from('chat_conversations').update({ calls_enabled: true }).eq('id', dm);
    if (on.error) throw new Error(`switch on: ${on.error.message}`);
    const allow = await supabaseAdmin.from('chat_call_allow').insert(people.map((u) => ({ user_id: u.user.id })));
    if (allow.error) throw new Error(`allow: ${allow.error.message}`);

    const { data: auth, error: refused } = await anonClient().auth.signInWithPassword({ email: holder.email, password: TEST_PASSWORD });
    if (!auth.session) throw new Error(`no session for the phone: ${refused?.message}`);
    const key = `sb-${new URL(process.env.VITE_SUPABASE_URL!).hostname.split('.')[0]}-auth-token`;
    await withPhonePage(async (p) => {
      // Seen once right after an install behind the lock: the page ran but reached no server, so it never registered.
      const online = await p.evaluate((u) => fetch(u, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(8000) }).then(() => true, () => false), `${process.env.VITE_SUPABASE_URL}/auth/v1/health`);
      if (!online) throw new Error('the app on the phone reaches no server: unlock the phone, open the test app once, start again');
      const taken = await p.evaluate(() => Object.keys(localStorage).some((k) => k.endsWith('-auth-token')));
      if (taken) throw new Error('someone is signed in to the test app; not touching their session');
      signedIn = true;
      await p.evaluate(([k, s]) => localStorage.setItem(k!, s!), [key, JSON.stringify(auth.session)]);
      await p.goto(`${APP}/chats/c/${dm}`);
      say('signed in on the phone; if Android asks about notifications, press Allow');
      await p.waitForFunction((id) => {
        const sent = JSON.parse(localStorage.getItem('cp_push_registration') ?? 'null')?.sent;
        return sent?.userId === id && sent.registered === true && sent.rings === true;
      }, holder.user.id, { timeout: 90_000, polling: 1000 });
    });
    say('the phone is registered to ring');

    ctx = await browser.newContext({ baseURL: APP, viewport: { width: 1280, height: 800 } });
    const mac = await ctx.newPage();
    await setTestSession(mac, caller.email);
    await mac.goto(`${APP}/chats/c/${dm}`);
    await expect(mac.getByTestId('chat-call-control')).toBeVisible({ timeout: 60_000 });

    const ring = async (name: string, video: boolean) => {
      await until('the phone locked', locked, 180_000);
      await sleep(3000);
      await mac.getByTestId(video ? 'chat-call-video' : 'chat-call-control').click();
      await until(`${name}: the call screen on the locked phone`, ringing, 30_000);
      await sleep(700);
      fs.writeFileSync(`${SHOTS}/locked-${name}.png`, execFileSync(ADB, ['-s', PHONE, 'exec-out', 'screencap', '-p'], { maxBuffer: 50e6, timeout: 20_000 }));
      say(`${name}: ringing over the lock (locked=${locked()})`);
    };
    const callOver = async () => {
      const close = mac.getByTestId('call-screen');
      await mac.goto(`${APP}/chats/c/${dm}`);
      await expect(close).toHaveCount(0, { timeout: 20_000 });
      await expect(mac.getByTestId('chat-call-control')).toBeVisible({ timeout: 60_000 });
    };

    /** Rings again when the person missed it: `answered` resolves false when the ring ran out. */
    const untilTaken = async (name: string, video: boolean, answered: () => Promise<boolean>) => {
      for (let i = 1; i <= 3; i++) {
        await ring(name, video);
        if (await answered()) return;
        say(`${name}: ring ${i} ran out unanswered; call screen gone=${!ringing()}, still locked=${locked()}`);
        await callOver();
      }
      throw new Error(`${name}: missed three times`);
    };
    const seen = (l: ReturnType<Page['getByTestId']>) => l.waitFor({ state: 'visible', timeout: 47_000 }).then(() => true, () => false);

    if (CALLS.includes('1')) {
    say('LOCK the phone. Call 1 (voice): press Accept and unlock.');
    await untilTaken('1-voice', false, () => seen(mac.getByTestId('chat-call-leave')));
    await until('unlocked, with the app open', () => !locked() && windows().includes(`mCurrentFocus=`) && /mCurrentFocus=.*com\.claritypledge\.app\.test\/.*MainActivity/.test(windows()), 30_000);
    await sleep(6000);
    const { data: live } = await supabaseAdmin.from('chat_calls').select('id').eq('conversation_id', dm).is('ended_at', null);
    expect(live?.length).toBe(1);
    // A pass is issued to a person who joins, so both people hold one only when the phone really joined.
    const { data: passes } = await supabaseAdmin.from('chat_call_passes').select('user_id').eq('call_id', live![0]!.id);
    const joined = new Set(passes?.map((p) => p.user_id));
    say(`1: accepted and connected; people who joined the running call: ${joined.size}`);
    expect(joined.size).toBe(2);
    await mac.getByTestId('chat-call-leave').click();
    await sleep(3000);
    await callOver();

    }
    if (CALLS.includes('2')) {
    say('LOCK the phone. Call 2 (video): press Decline.');
    await untilTaken('2-video', true, () => seen(mac.getByText('Call declined').first()));
    await sleep(1000);
    say(`2: the caller sees "Call declined"; phone still locked=${locked()}, call screen gone=${!ringing()}`);
    expect(locked()).toBe(true);
    expect(ringing()).toBe(false);
    await callOver();

    }
    if (CALLS.includes('3')) {
    say('Call 3 (voice): touch nothing; the caller gives up.');
    await ring('3-given-up', false);
    await sleep(5000);
    await mac.getByTestId('call-cancel').click();
    await until('3: the call screen closed', () => !ringing(), 15_000);
    say(`3: closed by itself, still locked=${locked()}`);
    expect(locked()).toBe(true);
    await callOver();

    }
    if (CALLS.includes('4')) {
    say('Call 4 (voice): touch nothing; nobody answers.');
    await ring('4-unanswered', false);
    const from = Date.now();
    await until('4: the call screen closed', () => !ringing(), 60_000);
    const rang = Math.round((Date.now() - from) / 1000);
    say(`4: closed by itself after about ${rang} s, still locked=${locked()}`);
    expect(locked()).toBe(true);
    expect(rang, 'it rang its time instead of closing early').toBeGreaterThan(30);
    await expect(mac.getByText('No answer').first()).toBeVisible({ timeout: 15_000 });
    }
    say(`DONE: ${CALLS.join(', ')}`);
  } finally {
    // The caller's page first: it would go on writing while its rows are deleted. A cleanup that fails, fails the run.
    await ctx?.close().catch(() => undefined);
    if (signedIn) {
      const out = await Promise.race([
        withPhonePage(async (p) => {
          await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.endsWith('-auth-token')) localStorage.removeItem(k); });
          await p.goto(`${APP}/feed`, { waitUntil: 'commit', timeout: 5000 });
        }).then(() => 'signed out', (e: Error) => e.message),
        sleep(45_000).then(() => 'timed out'),
      ]);
      say(`the phone: ${out}`);
      expect.soft(out, 'the TEST person is still signed in to the test app').toBe('signed out');
    }
    const ids = people.map((u) => u.user.id);
    const gone = async (what: string, q: PromiseLike<{ error: { message: string } | null }>) => expect.soft((await q).error, `cleanup: ${what}`).toBeNull();
    if (dm) await gone('the chat and its calls', supabaseAdmin.from('chat_conversations').delete().eq('id', dm));
    if (ids.length) await gone('the allow list', supabaseAdmin.from('chat_call_allow').delete().in('user_id', ids));
    if (org) {
      await gone('the organization chats', supabaseAdmin.from('chat_conversations').delete().eq('org_id', org.id));
      await gone('the organization', supabaseAdmin.from('organization').delete().eq('id', org.id));
    }
    if (ids.length) await deleteTestUsers(ids); // reports its own failures
  }
});
