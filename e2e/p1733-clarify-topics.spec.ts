/**
 * @file p1733-clarify-topics.spec.ts
 * @description P1733: Clarify on a recording drafts one point and "Another point" opens the list of the rest. Browser, as the thread's owner.
 * The press is made with the owner's own RPC (clarify_start_recording) and its run is finished by the service-role worker functions with hand-written
 * topics; the page then opens the Clarify thread. Picks and "Show 5 more" go through the real UI: the clarify-draft edge function is intercepted with
 * page.route, and the handler acts as the worker (begin / complete through service-role RPCs). The model is never called.
 */
import { test, expect, type Page, type Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { signIn, ok, RUN, type SignedIn } from './helpers/test-chat';

test.describe.configure({ mode: 'serial', timeout: 180_000 });

type Row = Record<string, unknown>;
const TAG = `P1733 ${RUN}`;
const admin = supabaseAdmin;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from(randomUUID().replace(/-/g, '').slice(0, 6), (c) => ALPHABET[c.charCodeAt(0) % 32]).join('');

let owner: TestUser;
let other: TestUser;
let asOwner: SignedIn;
let conv = '';
let roomId = '';
const sessionIds: string[] = [];
const lines: string[] = [];
let root = '';
let pressDraft = '';
const created: TestUser[] = [];
const delayMs = { pick: 600 };
const calls: Row[] = [];

async function spendClear() {
  await admin.from('mirror_ai_spend').delete().eq('owner_id', owner.user.id).eq('bucket', 'canvas');
}
const spendOf = async (draft: string) => (await admin.from('clarify_drafts').select('spend_id').eq('id', draft).single()).data?.spend_id as string | null;

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
const reply = (route: Route, status: number, body: Row) => route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });

/** Stands in for the clarify-draft edge function: the worker's begin and complete, with a hand-written result. */
async function installStub(page: Page) {
  await page.route('**/functions/v1/clarify-draft', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = (req.postDataJSON() ?? {}) as Row;
    calls.push(body);
    if (body.availability) return reply(route, 200, { enabled: true });
    if (body.draft_id) {
      const { data: run, error } = await admin.rpc('_clarify_begin_run', { p_draft: body.draft_id });
      if (error) return reply(route, 502, { state: 'failed', code: 'STUB' });
      if (run.status !== 'run') return reply(route, 202, { state: 'running', draft_id: body.draft_id });
      await new Promise((r) => setTimeout(r, delayMs.pick)); // lets the "drafting" state be seen
      const cite: string[] = run.focus_ids?.length ? run.focus_ids : [run.source_message.id];
      const { data: done, error: e2 } = await admin.rpc('_clarify_complete_run', {
        p_draft: body.draft_id,
        p_result: { decision: 'draft', statement: `${TAG} picked point ${randomUUID().slice(0, 6)}`, cited: { a: cite, b: [] } },
        p_usd: 0.01, p_run: run.run_token, p_topics: run.want_topics ? [] : null, p_kept: null,
      });
      if (e2 || done?.status !== 'done') return reply(route, 502, { state: 'failed', code: 'STUB', detail: e2?.message ?? done?.status });
      return reply(route, 200, { state: 'done', draft_id: body.draft_id });
    }
    if (body.topic_set_id) {
      await admin.from('mirror_ai_spend').delete().eq('owner_id', owner.user.id).eq('bucket', 'canvas');
      const { data: b, error } = await admin.rpc('_clarify_more_begin', { p_set: body.topic_set_id, p_owner: owner.user.id });
      if (error) return reply(route, 502, { state: 'failed', code: 'STUB' });
      if (b.status !== 'run') return reply(route, b.status === 'exhausted' ? 200 : 202, { state: b.status === 'exhausted' ? 'exhausted' : 'running', topic_set_id: body.topic_set_id });
      const moreRuns = (await admin.from('clarify_topic_sets').select('more_runs').eq('id', body.topic_set_id).single()).data?.more_runs as number;
      // the first run finds one new topic; later runs find nothing new (a repeat of a shown topic)
      const topics = moreRuns === 0
        ? [{ label: 'Fresh angle on hiring', row_ids: [lines[1], lines[2]] }]
        : [{ label: 'Same again', row_ids: [lines[0]], quote: 'cut the budget now' }];
      const { data: done, error: e2 } = await admin.rpc('_clarify_more_complete', { p_set: body.topic_set_id, p_run: b.run_token, p_topics: topics, p_usd: 0.01 });
      if (e2) return reply(route, 502, { state: 'failed', code: 'STUB' });
      const added = Number(done?.added ?? 0);
      return reply(route, 200, added > 0 ? { state: 'done', topic_set_id: body.topic_set_id, added } : { state: 'exhausted', topic_set_id: body.topic_set_id });
    }
    return reply(route, 400, { state: 'failed' });
  });
}

// "Another point" is the one way into the topic list while it has a row left to pick
const anotherPoint = (page: Page) => page.getByTestId('clarify-another');
const draftCards = (page: Page) => page.getByTestId(/^clarify-draft-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const topicRows = (page: Page) => page.locator('[data-testid^="clarify-topic-"][data-status]');

test.beforeAll(async () => {
  owner = await createTestUser({ name: `P1733 Owner ${RUN}` });
  other = await createTestUser({ name: `P1733 Other ${RUN}` });
  created.push(owner, other);
  asOwner = await signIn(owner);
  const [lo, hi] = [owner.user.id, other.user.id].sort();
  const c = await admin.from('chat_conversations').insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: owner.user.id }).select('id').single();
  if (c.error) throw new Error(`fixture dm: ${c.error.message}`);
  conv = c.data.id;
  const r = await admin.from('transcribe_rooms').insert({ code: newCode(), conversation_id: conv }).select('id').single();
  if (r.error) throw new Error(`fixture room: ${r.error.message}`);
  roomId = r.data.id;
  const seat: Record<string, string> = {};
  for (const [u, name] of [[owner, `P1733 Owner ${RUN}`], [other, `P1733 Other ${RUN}`]] as const) {
    const s = await admin.from('clarity_sessions').insert({ creator_name: name, creator_profile_id: u.user.id, state: {}, demo_status: 'waiting', partnership_status: 'pending', is_private: false }).select('id').single();
    if (s.error) throw new Error(`fixture session: ${s.error.message}`);
    sessionIds.push(s.data.id);
    const m = await admin.from('transcribe_room_members').insert({ room_id: roomId, profile_id: u.user.id, display_name: name, session_id: s.data.id, consent_given_at: new Date().toISOString() }).select('id').single();
    if (m.error) throw new Error(`fixture seat: ${m.error.message}`);
    seat[u.user.id] = m.data.id;
  }
  const t0 = Date.now() - 20 * 60_000;
  const line = async (who: TestUser, text: string, at: number) => {
    const x = await admin.from('transcribe_messages').insert({ room_id: roomId, member_id: seat[who.user.id], text: `${TAG} ${text}`, spoken_at: new Date(at).toISOString() }).select('id').single();
    if (x.error) throw new Error(`fixture line: ${x.error.message}`);
    lines.push(x.data.id);
  };
  await line(other, 'we should cut the budget now', t0);
  await line(owner, 'the budget cut hurts hiring', t0 + 3 * 60_000 + 10_000);
  await line(other, 'who owns the hiring plan', t0 + 7 * 60_000);

  // The press: the owner's own RPC, then the worker's begin and complete with hand-written topics.
  await spendClear();
  const s = await ok<Row>(asOwner.client.rpc('clarify_start_recording', { p_room: roomId }), 'clarify_start_recording');
  if (s.status !== 'started') throw new Error(`press did not start: ${JSON.stringify(s)}`);
  root = String(s.thread_root_id);
  pressDraft = String(s.draft_id);
  const run = await ok<Row>(admin.rpc('_clarify_begin_run', { p_draft: pressDraft }), '_clarify_begin_run');
  if (run.status !== 'run' || run.want_topics !== true) throw new Error(`press run unexpected: ${JSON.stringify({ status: run.status, want: run.want_topics })}`);
  const done = await ok<Row>(admin.rpc('_clarify_complete_run', {
    p_draft: pressDraft,
    p_result: { decision: 'draft', statement: `${TAG} the press point`, cited: { a: [lines[1]], b: [] } },
    p_usd: 0.01, p_run: await spendOf(pressDraft), p_kept: null,
    p_topics: [
      { label: 'Budget cut', row_ids: [lines[0]], quote: 'cut the budget now' },
      { label: 'Hiring harm', row_ids: [lines[1]], drafted: true },
      { label: 'Hiring plan owner', row_ids: [lines[2]] },
    ],
  }), '_clarify_complete_run');
  if (done.status !== 'done') throw new Error(`press complete: ${JSON.stringify(done)}`);
});

test.afterAll(async () => {
  const ids = created.map((u) => u.user.id);
  await admin.from('points').delete().like('statement', `${TAG}%`);
  await admin.from('mirror_ai_spend').delete().in('owner_id', ids);
  if (roomId) await admin.from('transcribe_rooms').delete().eq('id', roomId);
  if (sessionIds.length) await admin.from('clarity_sessions').delete().in('id', sessionIds);
  await deleteTestUsers(ids);
});

test.describe('P1733: the topic list on a recording Clarify', () => {
  let page: Page;
  const errors: string[] = [];
  const url = () => `/chats/c/${conv}?clarify=${root}`;

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await installStub(page);
    await setTestSession(page, owner.email);
  });
  test.afterAll(async () => { await page.context().close(); });

  test('smoke: page loads and has no console errors', async () => {
    await page.goto(url());
    await expect(page.getByTestId(`clarify-draft-${pressDraft}`)).toBeVisible({ timeout: 30_000 });
    expect(errors, `console errors: ${errors.join(' | ')}`).toEqual([]);
  });

  test('the press draft shows, with "Another point" opening a list of the two non-drafted topics with minute anchors', async () => {
    await expect(draftCards(page)).toHaveCount(1);
    await expect(page.getByText(`${TAG} the press point`)).toBeVisible();
    const toggle = anotherPoint(page);
    await expect(toggle).toHaveCount(1);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // the two buttons share one line at desktop, 375 px and 320 px (founder, 2026-11-28; at 280 px they stack, which this check fails on): same vertical centre, Publish to the right
    const publish = page.getByTestId(`clarify-publish-${pressDraft}`);
    // soft: one run reports every width that fails, not just the first. The describe is serial, so a failure here still skips the later flows (Codex r46 #3, r51 #5)
    for (const width of [1280, 375, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect.soft(await page.evaluate(() => window.innerWidth), 'control: the resize took effect').toBe(width);
      const a = await toggle.boundingBox();
      const p = await publish.boundingBox();
      expect.soft(a && p, `both buttons drawn at ${width}px`).toBeTruthy();
      if (!a || !p) continue;
      expect.soft(Math.abs((a.y + a.height / 2) - (p.y + p.height / 2)), `one line at ${width}px`).toBeLessThan(2);
      expect.soft(p.x, `Publish right of Another point at ${width}px`).toBeGreaterThanOrEqual(a.x + a.width);
      expect.soft(a.x, `Another point inside the viewport at ${width}px`).toBeGreaterThanOrEqual(0);
      expect.soft(p.x + p.width, `Publish inside the viewport at ${width}px (Codex r44 #3)`).toBeLessThanOrEqual(width);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const list = page.getByTestId('clarify-topic-list');
    await expect(list).toBeVisible();
    await expect(topicRows(page)).toHaveCount(2);
    // other test runs use the same labels: scope to this thread's set
    const set = (await admin.from('clarify_topic_sets').select('id').eq('press_draft_id', pressDraft).single()).data!;
    const mine = (await admin.from('clarify_topics').select('id,label,anchor_minute').eq('set_id', set.id)).data ?? [];
    const mineBy = Object.fromEntries(mine.map((r) => [r.label, r]));
    expect(mine.map((r) => r.label).sort(), 'control: this run\'s set holds exactly its three topics').toEqual(['Budget cut', 'Hiring harm', 'Hiring plan owner']);
    const budget = page.getByTestId(`clarify-topic-${mineBy['Budget cut'].id}`);
    const plan = page.getByTestId(`clarify-topic-${mineBy['Hiring plan owner'].id}`);
    await expect(budget).toContainText('Budget cut');
    await expect(budget).toContainText('0 min');
    await expect(plan).toContainText('7 min');
    await expect(budget).toHaveAttribute('data-status', 'idle');
    await expect(page.getByTestId(`clarify-topic-${mineBy['Hiring harm'].id}`), 'the drafted topic is not listed').toHaveCount(0);
  });

  test('tap a topic: drafting, then drafted with Open, and a second draft card; tapping it again makes no new draft', async () => {
    const set = (await admin.from('clarify_topic_sets').select('id').eq('press_draft_id', pressDraft).single()).data!;
    const topic = (await admin.from('clarify_topics').select('id,label').eq('set_id', set.id).eq('label', 'Hiring plan owner').single()).data!;
    const row = page.getByTestId(`clarify-topic-${topic.id}`);
    await spendClear();
    await row.click();
    await expect(row).toHaveAttribute('data-status', 'drafting', { timeout: 10_000 });
    await expect(row).toHaveAttribute('data-status', 'drafted', { timeout: 30_000 });
    await expect(row).toContainText('Drafted');
    await expect(row).toContainText('Open');
    await expect(draftCards(page)).toHaveCount(2, { timeout: 15_000 });
    const picked = (await admin.from('clarify_topics').select('draft_id').eq('id', topic.id).single()).data!.draft_id as string;
    expect(picked).toBeTruthy();
    expect(picked).not.toBe(pressDraft);
    await expect(page.getByTestId(`clarify-draft-${picked}`)).toBeVisible();

    const runsBefore = calls.filter((c) => c.draft_id).length;
    await row.click();
    await page.waitForTimeout(1500);
    await expect(draftCards(page)).toHaveCount(2);
    expect(calls.filter((c) => c.draft_id).length, 'no new run for a drafted topic').toBe(runsBefore);
    const linked = (await admin.from('clarify_drafts').select('id').eq('id', picked)).data ?? [];
    expect(linked).toHaveLength(1);
    const forTopic = (await admin.from('clarify_topics').select('id').eq('draft_id', picked)).data ?? [];
    expect(forTopic, 'exactly one topic row carries that draft').toHaveLength(1);
    const owned = (await admin.from('clarify_drafts').select('id').eq('owner_id', owner.user.id).eq('thread_root_id', root)).data ?? [];
    expect(owned, 'press draft plus one pick, nothing more').toHaveLength(2);
  });

  test('Show 5 more adds a topic; a second run with nothing new says "No more topics found."', async () => {
    const more = page.getByTestId('clarify-topics-more');
    await expect(more).toBeVisible();
    const before = await topicRows(page).count();
    await more.click();
    await expect(topicRows(page)).toHaveCount(before + 1, { timeout: 30_000 });
    await expect(page.getByTestId('clarify-topic-list')).toContainText('Fresh angle on hiring');
    await page.getByTestId('clarify-topics-more').click();
    await expect(page.getByTestId('clarify-topics-no-more')).toContainText('No more topics found.', { timeout: 30_000 });
    await expect(page.getByTestId('clarify-topics-more')).toHaveCount(0);
  });

  test('a tap before the topics have loaded shows "Loading…" on one line with Publish at 320 and 375 px, then opens the list (r66 Codex #3)', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((r) => { release = r; });
    const hold = async (route: Route) => { await held; await route.continue(); };
    await page.route('**/rest/v1/rpc/get_clarify_topics', hold);
    try {
      await page.setViewportSize({ width: 320, height: 900 }); // tapped at the narrowest width, so the phone's own entry point is exercised (r73 Codex #3)
      await page.goto(url());
      const toggle = anotherPoint(page);
      await expect(toggle).toBeVisible({ timeout: 30_000 });
      // the wait lasts while the read is held. A bounded click fails with its call log instead of running out the test's 3 minutes (the first try
      // of this test did)
      await toggle.click({ timeout: 15_000 });
      await expect(toggle).toContainText('Loading…');
      // the Publish beside it: the pick test made a newer draft, so the row's Publish is that draft's, not the press draft's (r67 Codex #3)
      const publish = toggle.locator('xpath=..').locator('[data-testid^="clarify-publish-"]');
      await expect(publish).toHaveCount(1);
      for (const width of [320, 375]) {
        await page.setViewportSize({ width, height: 900 });
        expect.soft(await page.evaluate(() => window.innerWidth), 'control: the resize took effect').toBe(width);
        await expect(toggle, `still waiting at ${width}px`).toContainText('Loading…');
        const a = await toggle.boundingBox();
        const p = await publish.boundingBox();
        expect.soft(a && p, `both buttons drawn at ${width}px`).toBeTruthy();
        if (!a || !p) continue;
        expect.soft(Math.abs((a.y + a.height / 2) - (p.y + p.height / 2)), `one line at ${width}px`).toBeLessThan(2);
        expect.soft(p.x, `Publish right of Loading… at ${width}px`).toBeGreaterThanOrEqual(a.x + a.width);
        expect.soft(p.x + p.width, `Publish inside the viewport at ${width}px`).toBeLessThanOrEqual(width);
        expect.soft(await page.evaluate(() => document.documentElement.scrollWidth), `no sideways scroll at ${width}px`).toBeLessThanOrEqual(width);
      }
      release();
      await expect(page.getByTestId('clarify-topic-list'), 'the held tap opens the list once the topics come').toBeVisible({ timeout: 30_000 });
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    } finally {
      release();
      await page.unroute('**/rest/v1/rpc/get_clarify_topics', hold);
      await page.setViewportSize({ width: 1280, height: 900 });
    }
  });
});
