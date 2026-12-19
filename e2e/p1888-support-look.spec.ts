/**
 * P1888: Support's rows have the same look as a one-to-one chat's, and what it recommends is drawn as cards. The messages
 * and the access row are stubbed (as in p1555-support.spec.ts); the story, the point and the position are real rows.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { purgeChatFor } from './helpers/test-chat';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestPoint, deleteTestPoint, type TestPoint } from './helpers/test-point';
import { createTestStory, deleteTestStory, type TestStory } from './helpers/test-story';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';

const SIZES = [{ width: 320, height: 640 }, { width: 375, height: 700 }, { width: 1280, height: 800 }];
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const ANSWER = 'Many people believe that a nod means they were understood. This story shows what happened when nobody checked. Do you agree with the point, and why?';
const STORY = 'We agreed on the plan in ten minutes. Everyone nodded. Two weeks later three people had built three different things, and each of them was sure they had done what we said. Nobody had lied and nobody had been careless. I had simply never asked anyone to tell me back what they had heard.';
const missing = '00000000-0000-4000-8000-000000000000';

let member: TestUser; let friend: TestUser; let story: TestStory; let point: TestPoint; let dm: string;
test.beforeAll(async () => {
  [member, friend] = await Promise.all([createTestUser({ name: 'Support Tester' }), createTestUser({ name: 'Story Author' })]);
  story = await createTestStory(friend.user.id, { content: STORY });
  point = await createTestPoint(friend.user.id, story.id, { statement: 'If someone nods, they have understood me.', tags: ['misunderstanding'] });
  // start_dm refuses strangers (P1751): the 1:1 is a fixture row, as in p1632-real-journey.spec.ts
  const [lo, hi] = [member.user.id, friend.user.id].sort();
  const made = await supabaseAdmin.from('chat_conversations').insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: member.user.id }).select('id').single();
  if (made.error) throw new Error(`dm fixture: ${made.error.message}`);
  dm = made.data.id as string;
  const { error } = await supabaseAdmin.from('chat_messages').insert({ conversation_id: dm, author_id: member.user.id, body: 'Where do I start?' });
  if (error) throw new Error(`message fixture: ${error.message}`);
});
test.afterAll(async () => {
  await purgeChatFor([member.user.id, friend.user.id], dm ? [dm] : []);
  await deleteTestPoint(point.id);
  await deleteTestStory(story.id);
  await Promise.all([deleteTestUser(member.user.id), deleteTestUser(friend.user.id)]);
});

/** Support's own page with one question and one answer. The links are this run's own, so the test does not depend on what the guide recommends today. */
async function open(page: Page, links: string[], storyId = story.id, who = member, earlier = 0) {
  const asked: string[] = [];
  const at = (min: number) => new Date(Date.UTC(2026, 0, 1, 9, min)).toISOString();
  const row = (r: Record<string, unknown>) => ({ id: crypto.randomUUID(), links: [], offer_team: false, client_id: null, state: null, started_at: null, ...r });
  const before = Array.from({ length: earlier }, (_, i) => row({ role: i % 2 ? 'agent' : 'member', body: `Earlier message ${i}. `.repeat(6), client_id: `e${i}`, state: 'done', created_at: new Date(Date.UTC(2025, 11, 31, 9, i)).toISOString() }));
  const rows = [...before, row({ role: 'member', body: 'Where do I start?', client_id: 'c1', state: 'done', created_at: at(1) }), row({ role: 'agent', body: ANSWER, links, offer_team: true, created_at: at(2) })];
  await page.route('**/support-links.generated.ts*', async (r) => {
    const res = await r.fetch();
    const own = {
      'story-1': { label: 'Read: everyone nodded', to: `/story/${storyId}` },
      'story-2': { label: 'Read: another story', to: `/story/${missing}` },
      'belief-1': { label: 'See the point: a nod', to: `/point/${point.id}` },
      'video-demo': { label: 'Watch: the 3-minute demo', to: 'https://www.youtube.com/watch?v=CljPsQeg0FU' },
      chats: { label: 'Open Chats', to: '/chats' },
    };
    const body = `${await res.text()}\nObject.assign(SUPPORT_LINKS, ${JSON.stringify(own)});`;
    await r.fulfill({ response: res, body });
  });
  await page.route('**/rest/v1/rpc/support_my_access*', (r) => r.fulfill({ headers: cors, json: { visible: true, ai_enabled: true } }));
  await page.route('**/rest/v1/support_messages*', (r) => r.fulfill({ headers: cors, json: [...rows].reverse() }));
  await page.route('**/functions/v1/support-agent', (r) => { asked.push(r.request().method()); return r.fulfill({ headers: cors, json: { state: 'done' } }); });
  await setTestSession(page, who.email);
  await page.goto('/support');
  await expect(page.getByText(ANSWER)).toBeVisible();
  return asked;
}

async function shot(page: Page, name: string) {
  if (!process.env.P1888_SHOTS) return;
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${process.env.P1888_SHOTS}/${name}-${page.viewportSize()!.width}.png` });
}

/** The measured look of one message row: picture, name, time, words, and the gap between picture and words. */
async function look(row: Locator, name: string, words: string) {
  const type = (l: Locator) => l.evaluate((e) => { const s = getComputedStyle(e); return [s.fontSize, s.lineHeight, s.fontWeight, s.color].join(' '); });
  const text = row.getByText(words, { exact: true });
  const avatar = row.locator('.w-9').first();
  const [box, body] = [await avatar.boundingBox(), await text.boundingBox()];
  return {
    column: Math.round(box!.width),
    disc: await avatar.evaluate((e) => { const d = [...e.querySelectorAll('*')].map((x) => x.getBoundingClientRect()).find((b) => b.width >= 30 && b.width <= 40); return d ? `${Math.round(d.width)}x${Math.round(d.height)}` : 'none'; }),
    gap: Math.round(body!.x - (box!.x + box!.width)),
    left: Math.round(box!.x),
    name: await type(row.getByText(name, { exact: true }).first()),
    time: await type(row.getByText(/^\d{1,2}:\d{2}/).first()),
    words: await type(text),
  };
}

for (const size of SIZES) {
  test(`at ${size.width}px: one card of each kind, the rest as buttons, no request to YouTube`, async ({ page }) => {
    const youtube: string[] = [];
    page.on('request', (r) => { if (/youtu|ytimg/.test(new URL(r.url()).hostname)) youtube.push(r.url()); });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize(size);
    await open(page, ['story-1', 'belief-1', 'video-demo', 'story-2', 'chats']);
    await expect(page.getByText('Where do I start?')).toBeAttached();
    await expect(page.getByText(ANSWER)).toBeInViewport(); // the words, not the end of the cards
    await shot(page, '1-answer');
    const storyCard = page.getByTestId('support-card-story');
    await expect(storyCard).toBeVisible();
    await page.getByTestId('support-card-video').scrollIntoViewIfNeeded();
    const pointCard = page.getByTestId('support-card-point');
    await expect(pointCard).toBeVisible();
    await expect(pointCard.getByText('Your position on a point is public.')).toBeVisible();
    await storyCard.scrollIntoViewIfNeeded(); await shot(page, '2-story');
    await pointCard.scrollIntoViewIfNeeded(); await shot(page, '3-point');
    const video = page.getByTestId('support-card-video');
    await video.scrollIntoViewIfNeeded(); await shot(page, '4-video');
    await expect.poll(() => video.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(300);
    for (const name of [/more actions/i, /add a story/i, /add a point/i]) await expect(page.getByTestId('support-page').getByRole('button', { name })).toHaveCount(0);
    await page.getByRole('button', { name: 'Ask the team' }).last().scrollIntoViewIfNeeded(); await shot(page, '5-end');
    for (const control of [/attach/i, /voice|record|dictat/i, /tag/i, /forward/i, /clarify/i]) await expect(page.getByTestId('support-page').getByRole('button', { name: control })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const small = await page.locator('[data-testid="support-page"] form button, [data-testid="support-page"] header button').evaluateAll((e) => e.filter((x) => x.getBoundingClientRect().height < 40).length);
    expect(small).toBe(0);
    expect(youtube).toEqual([]);
    expect(errors).toEqual([]);
  });

  test(`at ${size.width}px: a row measures the same as in a one-to-one chat`, async ({ page }) => {
    await page.setViewportSize(size);
    await setTestSession(page, member.email);
    await page.goto(`/chats/c/${dm}`);
    const inChat = page.getByTestId('message').filter({ hasText: 'Where do I start?' });
    await expect(inChat).toBeVisible();
    await shot(page, '6-chat');
    const chat = await look(inChat, 'Support Tester', 'Where do I start?');
    await open(page, []);
    const rows = page.getByTestId('support-row');
    const mine = await look(rows.filter({ hasText: 'Where do I start?' }), 'Support Tester', 'Where do I start?');
    const support = await look(rows.filter({ hasText: ANSWER }), 'ClarityPledge Support', ANSWER);
    const { left: _chatLeft, ...expected } = chat;
    const { left: _mineLeft, ...own } = mine;
    expect(own).toEqual(expected);
    expect(support).toMatchObject({ gap: chat.gap, disc: chat.disc, name: chat.name, time: chat.time, words: chat.words });
    if (size.width < 1024) expect(mine.left).toBe(chat.left);
  });
}

test('the member sees their own picture in Support, as in a one-to-one chat', async ({ page }) => {
  const picture = 'https://lh3.googleusercontent.com/a/p1888-test-picture';
  const set = await supabaseAdmin.from('profiles').update({ avatar_url: picture, avatar_provider: 'google' }).eq('id', friend.user.id);
  expect(set.error).toBeNull();
  await page.route(`${picture}*`, (r) => r.fulfill({ path: 'public/support-videos/CljPsQeg0FU.webp', contentType: 'image/webp' }));
  await setTestSession(page, friend.email);
  await supabaseAdmin.from('chat_messages').insert({ conversation_id: dm, author_id: friend.user.id, body: 'Hello from me' });
  const seen = async (row: Locator) => {
    const img = row.locator(`img[src^="${picture}"]`).first();
    await expect(img).toBeVisible();
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    const box = await img.boundingBox();
    return [Math.round(box!.width), Math.round(box!.height)];
  };
  await page.goto(`/chats/c/${dm}`);
  const chat = await seen(page.getByTestId('message').filter({ hasText: 'Hello from me' }));
  await open(page, [], story.id, friend);
  expect(await seen(page.getByTestId('support-row').filter({ hasText: 'Where do I start?' }))).toEqual(chat);
  await supabaseAdmin.from('profiles').update({ avatar_url: null, avatar_provider: null }).eq('id', friend.user.id);
});

test('a position taken on the card is on the point’s own page, and sends nothing to Support', async ({ page }) => {
  const asked = await open(page, ['belief-1']);
  const card = page.getByTestId('support-card-point');
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: /^disagree/i }).first().click();
  await expect.poll(async () => (await supabaseAdmin.from('point_positions').select('position').eq('point_id', point.id).eq('user_id', member.user.id).maybeSingle()).data?.position).toMatch(/disagree/);
  expect(asked).toEqual([]);
  await expect(page.getByTestId('support-row')).toHaveCount(3); // the opening line, the question, the answer
  await page.goto(`/point/${point.id}`);
  await expect(page.locator('button[aria-pressed="true"]').filter({ hasText: /disagree/i }).first()).toBeVisible();
});

test('a position that cannot be saved says so on the Support page', async ({ page }) => {
  await open(page, ['belief-1']);
  let refused = 0;
  await page.route(/\/rest\/v1\/(rpc\/)?[^?]*position/, (r) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(r.request().method())) return r.fallback();
    refused++;
    return r.fulfill({ headers: cors, status: 400, json: { code: '22000', message: 'refused by the test' } });
  });
  await page.getByTestId('support-card-point').getByRole('button', { name: /^unsure/i }).first().click();
  await expect(page.getByText(/not saved|failed to save/i).first()).toBeVisible();
  expect(refused).toBeGreaterThan(0);
});

test('in a long chat, the newest answer and a failed question are in view, and the page never pulls back who scrolls up', async ({ page }) => {
  await page.setViewportSize(SIZES[0]);
  await open(page, ['story-1', 'belief-1', 'video-demo'], story.id, member, 8);
  await expect(page.getByText(ANSWER).last()).toBeInViewport();
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route('**/functions/v1/support-agent', async (r) => {
    if (r.request().method() === 'OPTIONS') return r.fallback();
    await held;
    return r.fulfill({ headers: cors, json: { state: 'failed' } });
  });
  await page.getByRole('textbox').fill(`Does this work? ${'It is a long question. '.repeat(50)}`);
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText(/Does this work/)).toBeInViewport();
  answer();
  const again = page.getByRole('button', { name: 'Try again' });
  await expect(again).toBeVisible();
  await page.waitForTimeout(500);
  await expect(again).toBeInViewport({ ratio: 1 });
  // and the page never pulls a person back who scrolls up to read
  await page.mouse.move(160, 300);
  await page.mouse.wheel(0, -1500);
  await page.waitForTimeout(700);
  await expect(again).not.toBeInViewport();
});

test('a story that cannot be loaded leaves the answer and a working link', async ({ page }) => {
  await open(page, ['story-1'], missing);
  // up to the card's own 8 seconds plus the read
  const link = page.locator(`[data-testid="support-page"] a[href="/story/${missing}"]`);
  await expect(link).toBeVisible({ timeout: 12_000 });
  await expect(page.getByTestId('support-card-story')).toHaveCount(0);
});
