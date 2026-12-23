/**
 * @file p1857-walk.ts
 * @description P1857 rounds 8 and 9: what their two walks share. One meeting on TEST with its people, a page per person, the
 * checks that hold on every picture (at most one filled button, nothing wider than the screen, the round's filled button really
 * under the finger), and the clean-up of every row the walk made.
 */
import { expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import { supabaseAdmin as admin } from './supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './test-user';
import { isTestProjectUrl } from './e2e-namespace';
import { ok, purgeChatFor, signIn } from './test-chat';

export type Size = { width: number; height: number };
export const DESKTOP: Size = { width: 1280, height: 800 };
export const PHONE: Size = { width: 375, height: 667 };
export const NARROW: Size = { width: 320, height: 568 };
export const STEP = 20_000;
export const FILLED = 'rgb(37, 99, 235)';
export const FAKE = ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'];

export const visible = (p: Page, id: string) => p.locator(`[data-testid="${id}"]:visible`);
export const ask = (p: Page) => p.getByTestId('call-request-to-listen');
export const notice = (p: Page) => p.getByTestId('listening-request-notice');
export const sheetOf = (p: Page) => p.getByTestId('next-step');
export const panelOf = (p: Page) => p.getByTestId('call-chat-panel');
export const isFilled = (l: Locator) => l.evaluate((e, blue) => getComputedStyle(e).backgroundColor === blue, FILLED);
export const boxOf = async (l: Locator) => (await l.first().boundingBox())!;

export async function size(p: Page, s: Size) {
  await p.setViewportSize(s);
  await expect.poll(() => p.evaluate(() => `${window.innerWidth}x${window.innerHeight}`)).toBe(`${s.width}x${s.height}`);
}

/** D19: at most one filled button in view, on top at its own centre. A pressed choice that shows a state does not count, nor
 *  does a host's Admit, which is always filled (round 12, D130). */
export async function oneFilled(page: Page, when: string): Promise<string[]> {
  const filled = await page.evaluate((blue) => [...document.querySelectorAll<HTMLElement>('button:not([aria-pressed="true"]):not([data-call-always-filled]), a[role="button"]')]
    .filter((b) => {
      if (b.offsetParent === null || getComputedStyle(b).backgroundColor !== blue) return false;
      const r = b.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return top !== null && (top === b || b.contains(top));
    })
    .map((b) => (b.dataset.testid ?? b.innerText).slice(0, 40)), FILLED);
  expect(filled.length, `${when}: at most one filled button (D19): ${filled.join(', ')}`).toBeLessThanOrEqual(1);
  return filled;
}

export const fits = async (p: Page, when: string) => expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), `${when}: nothing wider than the screen`).toBeLessThanOrEqual(0);

/** D115: the whole button can be pressed: its own top, middle and bottom are what a finger there hits. */
export async function wholePressable(l: Locator, when: string) {
  await expect.poll(() => l.first().evaluate((e) => {
    const r = e.getBoundingClientRect();
    return r.height >= 36 && [r.top + 3, r.top + r.height / 2, r.bottom - 3].every((y) => { const t = document.elementFromPoint(r.left + r.width / 2, y); return t !== null && e.contains(t); });
  }), { message: `${when}: fully visible and pressable`, timeout: 5_000 }).toBe(true);
}

/** Every picture in view, by box. */
export const tiles = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLElement>('[data-testid="call-tile"]')].filter((e) => e.offsetParent !== null && e.getBoundingClientRect().height > 0)
  .map((e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; }));

export async function rate(page: Page, who: 'speaker' | 'listener', presses: number) {
  const card = page.locator(`[data-testid="listening-${who}-rating-card"]:visible`);
  await expect(card).toBeVisible({ timeout: STEP });
  await card.getByRole('slider').focus();
  for (let i = 0; i < presses; i += 1) await page.keyboard.press('ArrowRight');
  await card.getByRole('button', { name: 'Submit' }).click();
}

export async function toTen(page: Page) {
  await visible(page, 'listening-live-sliders').getByRole('slider').focus();
  for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowRight');
}

export interface Walk {
  shots: string;
  people: Record<string, TestUser>;
  conv: string;
  code: string;
  crashes: string[];
  /** Every page opened, in order. */
  pages: Page[];
  /** A signed-in page. `allowed: false`: the browser was not asked about the microphone and camera yet. */
  open: (who: string, path: string, viewport: Size, o?: { browser?: Browser; allowed?: boolean; first?: (p: Page) => Promise<void> }) => Promise<Page>;
  shot: (p: Page, name: string) => Promise<void>;
  /** The host starts the call. */
  start: (who: string, viewport: Size) => Promise<Page>;
  /** Lets in whoever is asking. */
  admit: (host: Page) => Promise<void>;
  /** Comes in by the meeting link. */
  join: (who: string, host: Page, viewport: Size) => Promise<Page>;
  story: (who: string, content: string) => Promise<string>;
  point: (who: string[], statement: string) => Promise<string>;
  failedShots: () => Promise<void>;
  cleanup: () => Promise<void>;
}

/** `names`: short name to full name; the first is the host. `baseURL`: another copy of the app. */
export async function makeWalk(tag: string, browser: Browser, names: Record<string, string>, baseURL?: string): Promise<Walk> {
  if (!isTestProjectUrl(process.env.VITE_SUPABASE_URL ?? '')) throw new Error(`${tag}: VITE_SUPABASE_URL is not the TEST server; refusing to run`);
  const shots = process.env.P1857_SHOTS_DIR ? `${process.env.P1857_SHOTS_DIR}/${tag}` : `test-results/${tag}-walk`; // another run empties test-results
  fs.rmSync(shots, { recursive: true, force: true });
  fs.mkdirSync(shots, { recursive: true });
  const contexts: BrowserContext[] = [];
  const crashes: string[] = [];
  const pages: Page[] = [];
  const stories: string[] = [];
  const points: string[] = [];
  const people = Object.fromEntries(await Promise.all(Object.entries(names).map(async ([k, name]) => [k, await createTestUser({ name })] as const)));
  const all = Object.values(people);
  const host = all[0]!;
  const { conversation_id: conv, code } = await ok<{ conversation_id: string; code: string }>((await signIn(host)).client.rpc('circle_create', {}), 'circle_create');
  await ok(admin.from('chat_conversations').update({ calls_enabled: true }).eq('id', conv), 'switch on');
  await ok(admin.from('chat_call_allow').insert(all.map((u) => ({ user_id: u.user.id }))), 'allow');
  await ok(admin.from('plan_exempt').insert({ user_id: host.user.id }).select('user_id'), 'no plan limits'); // goes with the profile

  const open: Walk['open'] = async (who, path, viewport, o = {}) => {
    const context = await (o.browser ?? browser).newContext({ viewport, ...(baseURL ? { baseURL } : {}), ...(o.allowed === false ? {} : { permissions: ['microphone', 'camera'] }) });
    contexts.push(context);
    await context.addInitScript(() => {
      const w = window as unknown as { askedBrowser: number };
      w.askedBrowser = 0;
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = (c) => { w.askedBrowser += 1; return real(c); };
    });
    const page = await context.newPage();
    pages.push(page);
    page.on('pageerror', (e) => crashes.push(e.message.slice(0, 200)));
    await setTestSession(page, people[who]!.email);
    await o.first?.(page);
    await page.goto(path);
    return page;
  };
  const inCall = (p: Page) => expect(p.getByTestId('call-screen')).toBeVisible({ timeout: 60_000 });
  const admit: Walk['admit'] = async (h) => {
    const popup = h.getByTestId('meeting-waiting-popup');
    await expect(popup).toBeVisible({ timeout: 60_000 });
    await popup.getByRole('button', { name: /Admit/ }).first().click();
    await expect(popup).toHaveCount(0, { timeout: STEP });
  };

  return {
    shots, people, conv, code, crashes, pages, open, admit,
    shot: async (p, name) => {
      await p.mouse.move(2, 2);
      await p.waitForTimeout(500);
      // The answer to one's own press stands over the pictures for 3 seconds.
      await expect(p.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 8_000 }).catch(() => undefined);
      await p.screenshot({ path: `${shots}/${name}.png` });
    },
    start: async (who, viewport) => {
      const p = await open(who, `/chats/c/${conv}`, viewport);
      await p.getByTestId('chat-call-control').click({ timeout: 60_000 });
      await inCall(p);
      return p;
    },
    join: async (who, h, viewport) => {
      const p = await open(who, `/m/${code}`, viewport);
      await p.getByRole('button', { name: 'Ask to join' }).click({ timeout: 60_000 });
      await admit(h);
      await inCall(p);
      return p;
    },
    story: async (who, content) => {
      const { id } = await ok<{ id: string }>(admin.from('stories').insert({ author_id: people[who]!.user.id, content, visibility: 'public' }).select('id').single(), 'story');
      stories.push(id);
      return id;
    },
    point: async (who, statement) => {
      const { id } = await ok<{ id: string }>(admin.from('points').insert({ statement, first_validator_id: people[who[0]!]!.user.id, visibility: 'public', tags: [], system_tags: ['st1'] }).select('id').single(), 'point');
      points.push(id);
      await ok(admin.from('point_positions').upsert(who.map((w) => ({ point_id: id, user_id: people[w]!.user.id, position: 'agree' })), { onConflict: 'point_id,user_id' }), 'positions');
      return id;
    },
    failedShots: async () => {
      for (const [i, c] of contexts.entries()) for (const p of c.pages()) await p.screenshot({ path: `${shots}/failed-page-${i}.png` }).catch(() => undefined);
    },
    cleanup: async () => {
      for (const c of contexts) await c.close().catch(() => undefined);
      const ids = all.map((u) => u.user.id);
      const failures: string[] = [];
      const step = async (name: string, run: () => PromiseLike<unknown>) => {
        try {
          const r = (await run()) as { error?: { message: string } | null } | undefined;
          if (r?.error) failures.push(`${name}: ${r.error.message}`);
        } catch (e) { failures.push(`${name}: ${(e as Error).message}`); }
      };
      await step('end calls', () => admin.from('chat_calls').update({ ended_at: new Date().toISOString(), end_reason: 'empty' }).eq('conversation_id', conv).is('ended_at', null));
      await step('calls', () => admin.from('chat_calls').delete().eq('conversation_id', conv));
      await step('rooms', () => admin.from('transcribe_rooms').delete().eq('conversation_id', conv));
      await step('allow', () => admin.from('chat_call_allow').delete().in('user_id', ids));
      await step('spend', () => admin.from('mirror_ai_spend').delete().in('owner_id', ids));
      await step('drafts', () => admin.from('clarify_drafts').delete().in('owner_id', ids));
      await step('sessions', () => admin.from('clarity_sessions').delete().in('creator_profile_id', ids));
      if (points.length) {
        await step('badges', () => admin.from('badge_points').delete().in('point_id', points));
        await step('positions', () => admin.from('point_positions').delete().in('point_id', points));
        await step('points', () => admin.from('points').delete().in('id', points));
      }
      if (stories.length) await step('stories', () => admin.from('stories').delete().in('id', stories));
      await step('chats', () => purgeChatFor(ids, [conv]));
      await step('users', () => deleteTestUsers(ids));
      if (failures.length) throw new Error(`${tag} cleanup failed: ${failures.join('; ')}`);
    },
  };
}
