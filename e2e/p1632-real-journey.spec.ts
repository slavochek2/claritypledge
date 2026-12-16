/**
 * @file p1632-real-journey.spec.ts
 * @description P1632: the founder's 6-step journey with the REAL model on TEST (no stub), two fresh test users in a 1:1 chat.
 * Not part of the suite: it calls Gemini and its answers vary. Run by hand: P1632_REAL=1 npx playwright test e2e/p1632-real-journey.spec.ts
 * Screenshots go to e2e/screenshots/p1632-real/. Test C needs a fake microphone, so it starts the chat's transcription for real on TEST.
 */
import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { supabaseAdmin as admin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { purgeChatFor, RUN } from './helpers/test-chat';

test.skip(!process.env.P1632_REAL, 'real-model run: set P1632_REAL=1');
test.describe.configure({ mode: 'serial', timeout: 600_000 });
test.use({ launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] } });

const SHOTS = 'e2e/screenshots/p1632-real';
const MODEL = 120_000;

let a: TestUser;
let b: TestUser;
let dm = '';
let ctx: BrowserContext;
let pa: Page;
const errors: string[] = [];
const log: string[] = [];

const thread = (p: Page) => p.getByRole('region', { name: 'Thread' });
const messages = (p: Page) => p.getByRole('log', { name: 'Messages' });
const latestStory = (p: Page) => thread(p).locator('[data-card="story"]:not([data-earlier])').last();

async function shot(name: string) {
  await pa.waitForTimeout(800);
  await pa.screenshot({ path: `${SHOTS}/${name}.png` });
  writeFileSync(`${SHOTS}/${name}.txt`, await pa.locator('body').ariaSnapshot().catch(() => ''));
  log.push(`shot ${name}`);
}

async function openDm() {
  await pa.goto(`/chats/c/${dm}`);
  await expect(pa.getByRole('textbox').last()).toBeVisible({ timeout: 30_000 });
}

async function send(text: string) {
  const box = pa.getByRole('textbox', { name: /Message/ }).last();
  await box.fill(text);
  await box.press('Enter');
  await expect(messages(pa).getByText(text.slice(0, 30)).first()).toBeVisible({ timeout: 15_000 });
}

async function clarifyOn(text: string) {
  const row = messages(pa).getByRole('listitem').filter({ hasText: text.slice(0, 30) }).first();
  await expect(async () => {
    await row.hover();
    await row.getByTestId('clarify-button').click({ timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await expect(thread(pa)).toBeVisible({ timeout: 30_000 });
}

/** Agree on the draft point, then Publish (confirming any dialog), until the thread says Published. */
async function publishPoint() {
  const point = thread(pa).getByRole('article', { name: /Draft point/ }).last();
  await point.getByRole('button', { name: 'Agree', exact: true }).locator('visible=true').first().click();
  const publish = thread(pa).getByRole('button', { name: /^Publish/ }).last();
  await expect(publish).toBeEnabled({ timeout: 10_000 });
  await publish.click();
  await pa.getByRole('alertdialog').or(pa.getByRole('dialog')).getByRole('button', { name: /^(Publish|Make public)/ }).first().click({ timeout: 3000 }).catch(() => {});
  await expect(thread(pa).getByText(/^Published\./).first()).toBeVisible({ timeout: 30_000 });
}

async function publishStory(): Promise<string> {
  const story = latestStory(pa);
  const id = ((await story.getAttribute('data-testid')) ?? '').replace('clarify-draft-', '');
  await thread(pa).getByTestId(`clarify-publish-${id}`).click();
  await pa.getByRole('alertdialog').or(pa.getByRole('dialog')).getByRole('button', { name: /^Publish/ }).first().click({ timeout: 3000 }).catch(() => {});
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { timeout: 30_000 }).toBeTruthy();
  return id;
}

/** Decisions 30 and 32: a story tells the owner's experience and reasoning in fresh words, to a reader: it repeats no owner sentence word for word,
 *  never talks to the partner, and never states the vote. Soft: every rule is checked and recorded, and any miss fails the test at its end. */
const STANCE = /\b(i|we) (strongly |slightly |somewhat |fully |completely )?(agree|disagree)\b|\bi'?m (not sure|unsure)\b|\bi am (not sure|unsure)\b/i;
const stories: { journey: string; owner: string; story: string }[] = [];
async function checkStory(journey: string, ownerText: string) {
  const story = (await latestStory(pa).getByTestId('clarify-story-text').innerText()).trim();
  stories.push({ journey, owner: ownerText, story });
  log.push(`${journey} story: ${story}`);
  const sentences = ownerText.replace(/\([^)]*\)/g, '').split(/(?<=[.!?:])\s+/).map((x) => x.trim().replace(/[.!?:]$/, '')).filter((x) => x.split(/\s+/).length >= 6);
  for (const x of sentences) expect.soft(story.toLowerCase(), `${journey}: the story repeats the owner's line "${x}" word for word`).not.toContain(x.toLowerCase());
  expect.soft(story, `${journey}: the story talks to the partner`).not.toMatch(/\b(you|your|yours)\b/i);
  expect.soft(story, `${journey}: the story states the vote`).not.toMatch(STANCE);
  expect.soft(story, `${journey}: the story is in the first person`).toMatch(/\bI\b|\b(?:[Mm]y|[Mm]e|[Ww]e|[Oo]ur|[Uu]s)\b/); // a capital I only: the i of "i.e." is not first person
}

async function storyMessageInChat(): Promise<number> {
  const { data } = await admin.from('chat_messages').select('id').eq('conversation_id', dm).eq('attachment_kind', 'story');
  return (data ?? []).length;
}

test.beforeAll(async ({ browser }) => {
  mkdirSync(SHOTS, { recursive: true });
  a = await createTestUser({ name: `P1632 Real Ada ${RUN}` });
  b = await createTestUser({ name: `P1632 Real Ben ${RUN}` });
  // start_dm refuses strangers (P1751): the 1:1 is a fixture row, as in p1733-clarify-topics.spec.ts
  const [lo, hi] = [a.user.id, b.user.id].sort();
  const c = await admin.from('chat_conversations').insert({ kind: 'dm', dm_user_a: lo, dm_user_b: hi, created_by: a.user.id }).select('id').single();
  if (c.error) throw new Error(`fixture dm: ${c.error.message}`);
  dm = c.data.id as string;
  ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['microphone'] });
  pa = await ctx.newPage();
  pa.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  await setTestSession(pa, a.email);
});

test.afterAll(async () => {
  writeFileSync(`${SHOTS}/log-${RUN}.txt`, [...log, ...errors].join('\n'));
  writeFileSync(`${SHOTS}/stories-${RUN}.json`, JSON.stringify(stories, null, 1));
  await ctx?.close();
  const ids = [a, b].filter(Boolean).map((u) => u.user.id);
  await purgeChatFor(ids, dm ? [dm] : []);
  const spend = (await admin.from('mirror_ai_spend').select('bucket, reserved_usd, actual_usd, state').in('owner_id', ids)).data ?? [];
  writeFileSync(`${SHOTS}/cost-${RUN}.json`, JSON.stringify({ calls: spend.length, actual_usd: spend.reduce((n, x) => n + Number(x.actual_usd ?? 0), 0), spend }, null, 1));
  await admin.from('mirror_ai_spend').delete().in('owner_id', ids);
  await deleteTestUsers(ids);
});

test('journey A: several points, the owner picks one, no reason in the chat, guesses, a tapped guess, the story in the chat', async () => {
  const msg = `Remote work beats the office for deep focus. Separately, weekly one-on-ones waste senior engineers' time. (${RUN})`;
  await openDm();
  await send(msg);
  // step 1: Clarify on the message
  await clarifyOn(msg);
  await shot('A1-clarify-pressed');
  // step 2: several points offered
  const list = thread(pa).getByTestId('clarify-topic-list');
  const draft = thread(pa).getByRole('article', { name: /Draft point/ });
  await expect(list.or(draft).first()).toBeVisible({ timeout: MODEL });
  await shot('A2-choices-or-point');
  // the message holds two separate claims: decision 34 offers them before drafting (a single draft here fails the journey)
  await expect(list, 'two points: the choices come first').toBeVisible();
  await expect(draft, 'and no draft before a choice').toHaveCount(0);
  const choice = list.locator('[data-testid^="clarify-topic-"][data-status]').first();
  log.push(`A picked: ${await choice.innerText()}`);
  await choice.click();
  await expect(draft.last()).toBeVisible({ timeout: MODEL });
  // the picked card's own Mirror line (no reason in the chat, so plan 'ask') is drawn before "I found 1 point" is checked absent,
  // and again after a reload (the drafts read alone). The topic list's turn has no such line, so this waits for the card's.
  const opening = thread(pa).getByText('I could not find your own reason for it.');
  const noCount = async (when: string) => {
    await expect(opening, `${when}: the picked card's Mirror line is drawn`).toBeVisible({ timeout: 30_000 });
    await expect(draft.last()).toBeVisible({ timeout: 30_000 });
    await expect(thread(pa).getByText(/I found 1 point/), `${when}: a picked point does not say "I found 1 point"`).toHaveCount(0);
  };
  await noCount('after the pick');
  await shot('A2b-picked-point-drafted');
  await pa.reload();
  await expect(thread(pa)).toBeVisible({ timeout: 30_000 });
  await noCount('after a reload');
  // step 3: publish the point: its card in the chat, the thread stays open
  await publishPoint();
  await expect(thread(pa)).toBeVisible();
  await expect(messages(pa).getByTestId('attachment-point').last()).toBeVisible({ timeout: 30_000 });
  await shot('A3-point-published');
  // step 4: no reason in the chat, so guesses, not a story
  const guesses = thread(pa).getByTestId('clarify-guesses');
  await expect(guesses, 'no reason in the chat: guesses are offered').toBeVisible({ timeout: MODEL });
  await expect(thread(pa).locator('[data-card="story"]'), 'and no story yet').toHaveCount(0);
  await shot('A4-guesses');
  // step 5: a tapped guess drafts the story with no further question
  const g = guesses.getByTestId('clarify-guess').first();
  log.push(`A guess: ${await g.innerText()}`);
  await g.click();
  await expect(latestStory(pa)).toBeVisible({ timeout: MODEL });
  await shot('A5-guess-tapped-story-drafted');
  await checkStory('A', msg);
  // step 6: publish the story: its own message in the chat, and the point card says 1 story
  const before = await storyMessageInChat();
  await publishStory();
  await expect.poll(storyMessageInChat, { message: 'the story posted as its own chat message', timeout: 30_000 }).toBe(before + 1);
  await openDm();
  await expect(messages(pa).getByTestId('attachment-point').last()).toContainText(/1 story/, { timeout: 30_000 });
  await shot('A6-story-in-chat');
  expect(errors, errors.join(' | ')).toEqual([]);
});

test('journey B: one point with the reason in the chat, drafted at once, then the story drafted from the reason', async () => {
  const msg = `Ten-minute standups work better for small teams: after we switched, our blockers came up a day earlier. (${RUN})`;
  await openDm();
  await send(msg);
  await clarifyOn(msg);
  await shot('B1-clarify-pressed');
  const list = thread(pa).getByTestId('clarify-topic-list');
  const draft = thread(pa).getByRole('article', { name: /Draft point/ });
  await expect(list.or(draft).first()).toBeVisible({ timeout: MODEL });
  await expect(draft.last(), 'one point: drafted at once').toBeVisible({ timeout: MODEL });
  await expect(list, 'and no choices').toHaveCount(0);
  // control for journey A: a point the press found alone, with its reason, does say the count line
  await expect(thread(pa).getByText(/I found 1 point and 1 story/), 'one point found alone says "I found 1 point and 1 story"').toBeVisible({ timeout: 30_000 });
  await shot('B2-point-drafted');
  await publishPoint();
  await shot('B3-point-published');
  // the reason is in the message: the story is drafted from it, with no guesses
  await expect(latestStory(pa), 'the story is drafted from the reason').toBeVisible({ timeout: MODEL });
  await expect(thread(pa).getByTestId('clarify-guesses'), 'and no guesses').toHaveCount(0);
  await shot('B4-story-drafted');
  await checkStory('B', msg);
  const before = await storyMessageInChat();
  await publishStory();
  await expect.poll(storyMessageInChat, { timeout: 30_000 }).toBe(before + 1);
  await openDm();
  await expect(messages(pa).getByTestId('attachment-point').last()).toContainText(/1 story/, { timeout: 30_000 });
  await shot('B6-story-in-chat');
  expect(errors, errors.join(' | ')).toEqual([]);
});

// AC "Real run on TEST" (second half) and decisions 31, 33, 35: "+ Add a story" on a point card in a chat, with the real model.
// The Mirror opens beside the chat with the point on top, the story reads "This chat" before and after Publish, a tapped guess drafts it with no question,
// Publish to chat puts it under the card and posts it in the chat, and the other person in the chat can open it.
test('journey D: "+ Add a story" on a chat point card, a tapped guess, Publish to chat, the other person reads it', async ({ browser }) => {
  const msg = `Code review comments should be questions, not orders. (${RUN})`;
  await openDm();
  await send(msg);
  await clarifyOn(msg);
  const list = thread(pa).getByTestId('clarify-topic-list');
  const draft = thread(pa).getByRole('article', { name: /Draft point/ });
  await expect(list.or(draft).first()).toBeVisible({ timeout: MODEL });
  if ((await draft.count()) === 0) await list.locator('[data-testid^="clarify-topic-"][data-status]').first().click();
  await expect(draft.last()).toBeVisible({ timeout: MODEL });
  await publishPoint();
  // back in the chat: the card, and its "+ Add a story"
  await openDm();
  const card = messages(pa).getByTestId('attachment-point').last();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const add = card.getByRole('button', { name: /Add a story/ }).or(card.getByRole('link', { name: /Add a story/ })).first();
  await expect(add).toBeVisible({ timeout: 30_000 });
  await shot('D1-chat-card');
  await add.click();
  await expect(thread(pa)).toBeVisible({ timeout: 30_000 });
  await expect(pa, 'the Mirror opens beside the chat').toHaveURL(new RegExp(`/chats/c/${dm}\\?(.*&)?clarify=`));
  await expect(thread(pa).getByTestId('clarify-partner'), 'the point is on top').toBeVisible({ timeout: 30_000 });
  const guesses = thread(pa).getByTestId('clarify-guesses');
  const story = latestStory(pa);
  await expect(guesses.or(story).first()).toBeVisible({ timeout: MODEL });
  await shot('D2-mirror-beside-chat');
  if ((await story.count()) === 0) {
    const g = guesses.getByTestId('clarify-guess').first();
    log.push(`D guess: ${await g.innerText()}`);
    await g.click();
  }
  await expect(story).toBeVisible({ timeout: MODEL });
  await expect(story.getByText('This chat').first(), 'the draft reads "This chat"').toBeVisible();
  await expect(story.getByText('Private', { exact: true }), 'not "Private"').toHaveCount(0);
  const id = ((await story.getAttribute('data-testid')) ?? '').replace('clarify-draft-', '');
  await expect(thread(pa).getByTestId(`clarify-publish-${id}`)).toContainText('Publish to chat');
  await shot('D3-story-this-chat');
  await checkStory('D', msg);
  const before = await storyMessageInChat();
  await publishStory();
  await expect.poll(storyMessageInChat, { message: 'the story posted as its own chat message', timeout: 30_000 }).toBe(before + 1);
  const sid = (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id as string;
  expect((await admin.from('point_chat_stories').select('message_id').eq('story_id', sid)).data, 'bound to the card').toHaveLength(1);
  await openDm();
  await expect(card).toContainText(/1 story/, { timeout: 30_000 });
  await shot('D4-story-under-card-and-in-chat');
  // the other person in the chat reads it; the card and the story message are both there for them
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pb = await ctxB.newPage();
  pb.on('pageerror', (e) => errors.push(`pageerror (other reader): ${e.message}`));
  await setTestSession(pb, b.email);
  await pb.goto(`/chats/c/${dm}`);
  const storyMsg = pb.getByRole('log', { name: 'Messages' }).getByTestId('attachment-story').last();
  await expect(storyMsg, 'the other person sees the story message').toBeVisible({ timeout: 30_000 });
  const text = (await admin.from('stories').select('content').eq('id', sid).single()).data!.content as string;
  await expect(storyMsg, 'and can read it').toContainText(text.slice(0, 30));
  // decision 33 in the icon-only slot of a posted story: the lock's name is the card's audience line, not "Only people you share with"
  await expect(storyMsg.getByRole('img', { name: 'Visible to you and everyone who can read this card.' }), 'the lock says who can read it').toBeVisible();
  await expect(storyMsg.getByRole('img', { name: /Only people you share with/ }), 'not the private wording').toHaveCount(0);
  await pb.screenshot({ path: `${SHOTS}/D5-other-person-reads.png` });
  await ctxB.close();
  expect(errors, errors.join(' | ')).toEqual([]);
});

test('C: the Clarify on a running transcription of the chat (the founder\'s first aim), at 1280, 375 and 320', async () => {
  await openDm();
  await pa.getByTestId('chat-transcribe-item').click();
  await shot('C0-transcribe-pressed');
  const clarify = pa.getByTestId('room-capture-bar-clarify').or(pa.getByTestId('call-transcribe-clarify')).first();
  await expect(clarify).toBeVisible({ timeout: 60_000 });
  for (const width of [1280, 375, 320]) {
    await pa.setViewportSize({ width, height: width === 1280 ? 900 : 740 });
    await expect.poll(() => pa.evaluate(() => window.innerWidth)).toBe(width);
    const box = await clarify.boundingBox();
    log.push(`C clarify @${width}: ${JSON.stringify(box)} text=${await clarify.innerText()}`);
    expect(box, `Clarify drawn at ${width}`).not.toBeNull();
    expect(box!.height, `Clarify at least 40 px tall at ${width}`).toBeGreaterThanOrEqual(40);
    expect(box!.x >= 0 && box!.x + box!.width <= width && box!.y >= 0, `Clarify inside the screen at ${width}`).toBe(true);
    // decision 37: the filled primary with its word at every width, and the bar's row still fits (no control pushed off or squeezed under 40 px)
    await expect(clarify, `the word "Clarify" shows at ${width}`).toHaveText(/Clarify/);
    await pa.mouse.move(0, (width === 1280 ? 900 : 740) - 1); // never over a button, so no hover colour
    expect(await clarify.evaluate((el) => getComputedStyle(el).backgroundColor), `Clarify is filled blue at ${width}`).toBe('rgb(37, 99, 235)');
    const row = pa.getByTestId('room-capture-bar-row');
    await expect(row, `the short bar is the form on a chat page at ${width}`).toBeVisible();
    {
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth), `the bar's row fits at ${width}`).toBe(true);
      for (const id of ['room-capture-bar-end', 'room-capture-bar-open']) {
        const b = await pa.getByTestId(id).boundingBox();
        expect(b && b.x + b.width <= width && b.height >= 40, `${id} on screen and 40 px at ${width}`).toBe(true);
      }
    }
    await shot(`C1-transcription-clarify-${width}`);
  }
  await pa.setViewportSize({ width: 1280, height: 900 });
  // the transcription is stopped by its own control, and the bar's Clarify goes with it (the room row goes with the chat in afterAll)
  await pa.getByTestId('room-capture-bar-end').or(pa.getByTestId('call-transcribe-stop')).first().click({ timeout: 10_000 });
  await expect(clarify).toBeHidden({ timeout: 30_000 });
  await shot('C2-stopped');
  expect(errors, errors.join(' | ')).toEqual([]);
});
