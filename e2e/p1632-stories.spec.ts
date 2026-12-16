/**
 * @file p1632-stories.spec.ts
 * @description P1632: Clarify drafts points AND stories, linked. Real browser, two fresh test users, against the shared TEST backend.
 * The clarify-draft edge function is replaced by its REAL handler run in this process with the REAL deterministic stub
 * (e2e/helpers/p1632-clarify-worker.ts): no model is called and no stub token is needed. Every other call (RPCs, reads) is the app's own.
 * Screenshots of each new screen state at 1280, 375 and 320 px go to e2e/screenshots/p1632/.
 */
import { test, expect, type Page, type Browser, type BrowserContext, type Locator } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUsers, setTestSession, type TestUser } from './helpers/test-user';
import { signIn, mirrorOf, RUN, type SignedIn } from './helpers/test-chat';
import { installClarifyWorker, type WorkerControl } from './helpers/p1632-clarify-worker';

test.describe.configure({ mode: 'serial', timeout: 240_000 });

const SHOTS = 'e2e/screenshots/p1632';
mkdirSync(SHOTS, { recursive: true });
const DUMP = process.env.P1632_DUMP_DIR;
const admin = supabaseAdmin;

let a: TestUser;
let b: TestUser;
let asA: SignedIn;
let asB: SignedIn;
let mirrorA = '';
let mirrorB = '';
const created: TestUser[] = [];
const ctlA: WorkerControl = { enabled: true, calls: [] };
const ctlB: WorkerControl = { enabled: true, calls: [] };
let ctxA: BrowserContext;
let ctxB: BrowserContext;
let pa: Page;
let pb: Page;
const errorsA: string[] = [];
const widthsSeen: Record<string, number[]> = {};

/** Every new screen state at three widths; each resize is confirmed from window.innerWidth. */
/** `focus`: an element scrolled into view at each width, so the shot shows the state its name claims. */
async function shoot(page: Page, name: string, focus?: Locator) {
  const seen: number[] = [];
  for (const width of [1280, 375, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(300);
    const inner = await page.evaluate(() => window.innerWidth);
    expect.soft(inner, `${name}: resize to ${width} took effect`).toBe(width);
    seen.push(inner);
    const scroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect.soft(scroll, `${name} @${width}: no horizontal scroll`).toBeLessThanOrEqual(0);
    if (focus) await focus.scrollIntoViewIfNeeded().catch(() => {});
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: false });
  }
  widthsSeen[name] = seen;
  await page.setViewportSize({ width: 1280, height: 900 });
}

const thread = (p: Page) => p.getByRole('region', { name: 'Thread' });
const storyCards = (p: Page) => thread(p).locator('[data-card="story"]');
const latestStory = (p: Page) => thread(p).locator('[data-card="story"]:not([data-earlier])').last();
const draftIdOf = async (l: Locator) => ((await l.getAttribute('data-testid')) ?? '').replace('clarify-draft-', '');
const clarifyBox = (p: Page) => thread(p).getByRole('textbox');

async function openMirror(p: Page, mirror: string) {
  await p.goto(`/chats/c/${mirror}`);
  await expect(p.getByRole('textbox', { name: /Write to your mirror agent/ })).toBeVisible({ timeout: 30_000 });
}

async function sendInMirror(p: Page, text: string) {
  const box = p.getByRole('textbox', { name: /Write to your mirror agent/ });
  await box.fill(text);
  await box.press('Enter');
  await expect(p.getByRole('log', { name: 'Messages' }).getByText(text.slice(0, 30)).first()).toBeVisible({ timeout: 15_000 });
}

async function pressClarifyOn(p: Page, text: string) {
  const row = p.getByRole('log', { name: 'Messages' }).getByRole('listitem').filter({ hasText: text.slice(0, 30) }).first();
  // the hover toolbar moves when the mirror agent's reply lands: hover and click again until it takes
  await expect(async () => {
    await row.hover();
    await row.getByRole('button', { name: 'Clarify with your mirror agent' }).click({ timeout: 3000 });
  }).toPass({ timeout: 30_000 });
  await expect(thread(p)).toBeVisible({ timeout: 20_000 });
}

async function answerInThread(p: Page, text: string) {
  const box = clarifyBox(p);
  // the composer says "Your own words" once the thread knows it is asking (an answer typed before that is sent as a point instruction)
  await expect(box).toHaveAccessibleName('Your own words', { timeout: 15_000 });
  await box.fill(text);
  await box.press('Enter');
}

/** Share a Story on the feed: the Mirror opens, story first. */
async function shareStoryFromFeed(p: Page) {
  await p.goto('/feed');
  await p.getByRole('link', { name: 'Share a Story' }).first().click();
}

test.beforeAll(async ({ browser }: { browser: Browser }) => {
  a = await createTestUser({ name: `P1632 Ada ${RUN}` });
  b = await createTestUser({ name: `P1632 Ben ${RUN}` });
  created.push(a, b);
  asA = await signIn(a);
  asB = await signIn(b);
  mirrorA = await mirrorOf(asA);
  mirrorB = await mirrorOf(asB);
  ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  pa = await ctxA.newPage();
  pb = await ctxB.newPage();
  pa.on('pageerror', (e) => errorsA.push(`pageerror: ${e.message}`));
  await installClarifyWorker(pa, ctlA);
  await installClarifyWorker(pb, ctlB);
  await setTestSession(pa, a.email);
  await setTestSession(pb, b.email);
});

// eslint-disable-next-line no-empty-pattern -- Playwright requires the first argument to be a pattern
test.afterEach(async ({}, info) => {
  if (info.status !== info.expectedStatus && DUMP) {
    for (const u of [a, b]) { const rows = (await admin.from('clarify_drafts').select('id,kind,state,run_kind,guess_state,guess_place,guesses,error_code,source_message_id,thread_root_id,story_plan,offer_kind,reason_line_ids,owner_line_ids,plan_lines,cited_line_ids,reply_text,source_file_id,link_point_id,published_story_id,visibility,created_at').eq('owner_id', u.user.id).order('created_at')).data;
    writeFileSync(`${DUMP}/${info.title.slice(0, 40).replace(/\W+/g, '_')}-drafts-${u === a ? 'a' : 'b'}.json`, JSON.stringify(rows, null, 1)); }
    for (const [n, p] of [['a', pa], ['b', pb]] as const) {
      writeFileSync(`${DUMP}/${info.title.slice(0, 40).replace(/\W+/g, '_')}-${n}.txt`, `${p.url()}\n${await p.locator('body').ariaSnapshot().catch(() => '')}`);
      await p.screenshot({ path: `${DUMP}/${info.title.slice(0, 40).replace(/\W+/g, '_')}-${n}.png` }).catch(() => {});
    }
  }
});

test.afterAll(async () => {
  await ctxA?.close();
  await ctxB?.close();
  const ids = created.map((u) => u.user.id);
  await admin.from('mirror_ai_spend').delete().in('owner_id', ids);
  await deleteTestUsers(ids);
});

const CLAIM_MSG = `STUB-TOPICS Remote work beats the office ${RUN} | STUB-REASON I shipped twice as much from home last year`;

test('smoke + press on a message with a claim and a reason: point first, then the story after Publish', async () => {
  await openMirror(pa, mirrorA);
  await sendInMirror(pa, CLAIM_MSG);
  await pressClarifyOn(pa, CLAIM_MSG);
  await expect(thread(pa).getByText('I found 1 point and 1 story. Let’s start with the point.')).toBeVisible({ timeout: 30_000 });
  const point = thread(pa).getByRole('article', { name: /Draft point/ });
  await expect(point).toBeVisible();
  await expect(storyCards(pa), 'no story card before the point is published').toHaveCount(0);
  await shoot(pa, '01-press-found-both-point-first');
  await point.getByRole('button', { name: 'Agree', exact: true }).locator('visible=true').first().click();
  const publish = thread(pa).getByRole('button', { name: 'Publish', exact: true }).first();
  await expect(publish).toBeEnabled({ timeout: 10_000 });
  await publish.click();
  await expect(thread(pa).getByText(/Published\. You also gave your reason\. Here is a draft of your story\.|Published\. I may have found your reason too\./)).toBeVisible({ timeout: 30_000 });
  await expect(storyCards(pa).first()).toBeVisible({ timeout: 30_000 });
  await expect(storyCards(pa).first()).toContainText('I shipped twice as much from home last year');
  await shoot(pa, '02-story-offer-after-point-publish');
  expect(errorsA, errorsA.join(' | ')).toEqual([]);
});

test('editing the story card and publishing it Private (second half: visibility locked to the point)', async () => {
  const card = latestStory(pa);
  const id = await draftIdOf(card);
  await thread(pa).getByTestId(`clarify-edit-${id}`).click();
  const editor = thread(pa).getByTestId('clarify-story-editor-text');
  await editor.fill(`I shipped twice as much from home last year, edited ${RUN}.`);
  await shoot(pa, '03-story-editor');
  await thread(pa).getByTestId('clarify-story-editor-save').click();
  await expect(thread(pa).getByTestId('clarify-story-text').last()).toContainText(`edited ${RUN}`, { timeout: 15_000 });
  // the second half takes the published point's visibility, locked
  const vis = card.getByRole('button', { name: /Private|Public/ });
  if (await vis.count()) await expect(vis.first()).toBeDisabled();
  await thread(pa).getByTestId(`clarify-publish-${id}`).click();
  await expect(thread(pa).getByRole('alertdialog'), 'a private story shows no public warning').toHaveCount(0);
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { message: `the story was published (toasts: ${await pa.getByRole('region', { name: /Notifications/ }).innerText({ timeout: 1000 }).catch(() => '')})`, timeout: 20_000 }).toBeTruthy();
  const d = (await admin.from('clarify_drafts').select('published_story_id, visibility').eq('id', id).single()).data!;
  expect(d.published_story_id, 'the story was created').toBeTruthy();
  const s = (await admin.from('stories').select('visibility').eq('id', d.published_story_id).single()).data!;
  expect(s.visibility).toBe('private');
  await shoot(pa, '04-story-published-private');
});

/** Publishes a public point through the owner's own Mirror (press, Agree, Public, Publish) and returns its id. */

async function publishPublicPoint(p: Page, mirror: string, owner: TestUser, phrase: string, extra = ''): Promise<string> {
  const msg = `STUB-TOPICS ${phrase}${extra}`;
  await openMirror(p, mirror);
  await sendInMirror(p, msg);
  await pressClarifyOn(p, msg);
  const point = thread(p).getByRole('article', { name: /Draft point/ }).last();
  await expect(point).toBeVisible({ timeout: 30_000 });
  await point.getByRole('button', { name: 'Agree', exact: true }).locator('visible=true').first().click();
  await point.getByRole('button', { name: 'Private' }).click();
  const pub = p.getByRole('menuitem', { name: /Public/ }).or(p.getByRole('menuitemradio', { name: /Public/ })).or(p.getByRole('option', { name: /Public/ }));
  // the menu renders after the click: wait for it. A one-shot count read 0 before it rendered, skipped the switch, and the point was published Private (run of 2026-12-08)
  await expect(pub.first(), 'the visibility menu offers Public').toBeVisible({ timeout: 10_000 });
  await pub.first().click();
  const confirm = p.getByRole('alertdialog').or(p.getByRole('dialog')).getByRole('button', { name: /^(Make public|Publish)$/ });
  const statement = async () => (await admin.from('points').select('id').eq('first_validator_id', owner.user.id).eq('visibility', 'public').ilike('statement', `%${phrase}%`)).data?.[0]?.id ?? '';
  let id = '';
  // every click here has its own timeout: a click that waits without one stalls the loop, so it never reads the database again
  await expect(async () => {
    if (await confirm.first().isVisible()) await confirm.first().click({ timeout: 3000 }).catch(() => {});
    else if (!(await statement())) await thread(p).getByRole('button', { name: 'Publish', exact: true }).last().click({ timeout: 3000 });
    await confirm.first().waitFor({ timeout: 3000 }).then(() => confirm.first().click({ timeout: 3000 })).catch(() => {});
    id = await statement();
    const dialogs = p.getByRole('alertdialog').or(p.getByRole('dialog'));
    const seen = `dialogs: ${await dialogs.count()} "${(await dialogs.first().innerText({ timeout: 1000 }).catch(() => '')).slice(0, 120)}", confirm buttons: ${await confirm.count()}`;
    expect(id, `published (toasts: ${await p.getByRole('region', { name: /Notifications/ }).innerText({ timeout: 1000 }).catch(() => '')}; ${seen})`).not.toBe('');
  }).toPass({ timeout: 40_000 });
  return id;
}

/** "+ Add a story" on a point page: the Mirror opens on a thread with that point as the fixed partner. */

async function addStoryOnPoint(p: Page, pointId: string) {
  await p.goto(`/point/${pointId}`);
  const add = p.getByRole('button', { name: /Add a story/ }).first();
  await expect(add).toBeVisible({ timeout: 30_000 });
  await add.click();
  await expect(thread(p)).toBeVisible({ timeout: 30_000 });
}

/** Pasted conversations that came back as a plain point draft instead of a tick list (product bug; checked in the last test). */

const pasteMisses: string[] = [];

const benPoints: string[] = [];

/** Paste a conversation as a story answer. First through Share a Story (the spec's path); if that gives no tick list the miss is recorded and
 * the same text is pasted as the answer of "+ Add a story" on one of Ben's public points, so the tick-list steps still run. */

async function pasteForTicks(p: Page, text: string, label: string, fallbackPoint: string): Promise<Locator> {
  const ticks = thread(p).locator('[data-testid^="clarify-ticks-"]').last();
  const point = thread(p).getByRole('article', { name: /Draft point/ });
  await shareStoryFromFeed(p);
  await expect(thread(p).getByText('What happened? Tell me in your own words, or upload a file.')).toBeVisible({ timeout: 30_000 });
  await answerInThread(p, text);
  await expect(ticks.or(point).first()).toBeVisible({ timeout: 30_000 });
  if (await ticks.isVisible()) return ticks;
  pasteMisses.push(`${label}: Share a Story answer gave a point draft, no tick list`);
  await shoot(p, `bug-share-story-paste-gave-point-${label}`);
  await addStoryOnPoint(p, fallbackPoint);
  await shoot(p, `fallback-add-story-${label}`);
  await answerInThread(p, text);
  await expect(ticks).toBeVisible({ timeout: 30_000 });
  return ticks;
}

test('Ben publishes three public points through his Mirror (setup through the UI)', async () => {
  benPoints.push(await publishPublicPoint(pb, mirrorB, b, `Four day weeks work ${RUN}`));
  benPoints.push(await publishPublicPoint(pb, mirrorB, b, `Standups waste time ${RUN}`));
  benPoints.push(await publishPublicPoint(pb, mirrorB, b, `Budgets should be cut ${RUN}`));
  expect(new Set(benPoints).size).toBe(3);
});

test('"Write it myself" is hidden in a normal run (decision 27: only at the limit or when drafting fails)', async () => {
  await shareStoryFromFeed(pa);
  await expect(clarifyBox(pa)).toBeVisible({ timeout: 30_000 });
  await pa.waitForTimeout(3000);
  await expect(thread(pa).getByRole('link', { name: 'Write it myself' })).toHaveCount(0);
  await shoot(pa, '12-no-write-it-myself');
});

test('drafting unavailable: Share a Story opens today\'s page', async () => {
  ctlA.enabled = false;
  await pa.goto('/feed');
  await pa.evaluate(() => sessionStorage.clear());
  await pa.reload();
  await pa.getByRole('link', { name: 'Share a Story' }).first().click();
  await expect(pa).toHaveURL(/\/create$/, { timeout: 15_000 });
  ctlA.enabled = true;
  await pa.evaluate(() => sessionStorage.clear());
});

let pointB = '';

test('"+ Add a story" on a point opens the Mirror with that point as the fixed partner', async () => {
  // Ada presses "+ Add a story" on Ben's public point
  pointB = benPoints[0];
  await pa.goto(`/point/${pointB}`);
  await expect(pa.getByRole('button', { name: /Add a story/ }).first()).toBeVisible({ timeout: 30_000 });
  await shoot(pa, '13-point-page-add-story');
  await addStoryOnPoint(pa, pointB);
  await expect(thread(pa).getByText('How did you come to see it that way?')).toBeVisible({ timeout: 15_000 });
  const root = pa.url().match(/\/t\/([0-9a-f-]{36})/)?.[1] ?? '';
  const start = (await admin.from('clarify_thread_starts').select('start_kind, partner_point_id').eq('root_id', root).single()).data;
  expect(start, 'the thread starts from that point').toMatchObject({ start_kind: 'for_point', partner_point_id: pointB });
  const shown = await thread(pa).getByText('Four day weeks work').count();
  if (shown === 0) test.info().annotations.push({ type: 'observation', description: 'the partner point is not shown in the thread before a story draft exists' });
  await shoot(pa, '14-add-story-on-point-question');
});

test('file upload: a text file gives the tick list; a small PDF is read through the extractor and counted against the limit', async () => {
  await openMirror(pa, mirrorA);
  const txt = `Anna: STUB-REASON We should open a second shop ${RUN}\nBob: STUB-REASON The first one barely pays\nAnna: STUB-REASON I ran the numbers twice ${RUN}\nBob: I still say wait\n`;
  await expect(pa.getByRole('button', { name: 'Upload' }).first()).toBeVisible();
  await pa.getByTestId('canvas-upload-input').first().setInputFiles({ name: `p1632-${RUN}.txt`, mimeType: 'text/plain', buffer: Buffer.from(txt) });
  await expect(thread(pa)).toBeVisible({ timeout: 30_000 });
  await expect(thread(pa).getByText(`p1632-${RUN}.txt`).first()).toBeVisible({ timeout: 30_000 });
  await expect(thread(pa).locator('[data-testid^="clarify-ticks-"], article').first()).toBeVisible({ timeout: 30_000 });
  await shoot(pa, '18-text-file-thread');
  // spec "Files": point first, no question; after Publish the tick list, nothing ticked; the story uses only the ticked line
  const fpoint = thread(pa).getByRole('article', { name: /Draft point/ }).last();
  await expect(fpoint).toBeVisible({ timeout: 30_000 });
  await expect(thread(pa).getByText('How did you come to see it that way?'), 'no question before the point').toHaveCount(0);
  await fpoint.getByRole('button', { name: 'Agree', exact: true }).locator('visible=true').first().click();
  const fpub = thread(pa).getByRole('button', { name: 'Publish', exact: true }).last();
  await expect(fpub).toBeEnabled({ timeout: 10_000 });
  await expect(async () => {
    await fpub.click({ timeout: 2000 }).catch(() => {});
    await expect(thread(pa).getByText('Published. I may have found your reason too.')).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 30_000 });
  await expect(thread(pa).getByText('Published. I may have found your reason too.')).toBeVisible({ timeout: 30_000 });
  const fticks = thread(pa).locator('[data-testid^="clarify-ticks-"]').last();
  await expect(fticks, 'a file of two named speakers gives the tick list').toBeVisible({ timeout: 30_000 });
  for (const c of await fticks.getByRole('checkbox').all()) await expect(c, 'nothing ticked beforehand').not.toBeChecked();
  await fticks.getByRole('checkbox', { name: /We should open a second shop/ }).first().click();
  await fticks.getByRole('button', { name: 'Draft my story' }).click();
  const fstory = latestStory(pa);
  await expect(fstory).toBeVisible({ timeout: 30_000 });
  const ftext = await fstory.getByTestId('clarify-story-text').innerText();
  expect(ftext).toContain('We should open a second shop');
  expect(ftext, 'only the ticked line is used').not.toContain('I ran the numbers twice');
  expect(ftext).not.toContain('barely pays');
  await shoot(pa, '18b-file-story-from-ticked-line');

  const before = (await admin.from('mirror_ai_spend').select('id', { count: 'exact', head: true }).eq('owner_id', a.user.id)).count ?? 0;
  await openMirror(pa, mirrorA);
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
  await pa.getByTestId('canvas-upload-input').first().setInputFiles({ name: `p1632-${RUN}.pdf`, mimeType: 'application/pdf', buffer: pdf });
  await expect(thread(pa).getByText(`p1632-${RUN}.pdf`).first()).toBeVisible({ timeout: 30_000 });
  await expect(thread(pa).getByText(/bookkeeping/i).first()).toBeVisible({ timeout: 30_000 });
  const after = (await admin.from('mirror_ai_spend').select('id', { count: 'exact', head: true }).eq('owner_id', a.user.id)).count ?? 0;
  expect(after, 'reading the PDF was counted against the daily limit').toBeGreaterThan(before);
  await shoot(pa, '19-pdf-file-thread');
});

test('the second account cannot see any of the first account\'s drafts', async () => {
  const mine = (await admin.from('clarify_drafts').select('id').eq('owner_id', a.user.id)).data ?? [];
  expect(mine.length, 'control: Ada has drafts').toBeGreaterThan(0);
  const seen = await asB.client.from('clarify_drafts').select('id, story_text').in('id', mine.map((d) => d.id));
  expect(seen.data ?? [], 'Ben reads none of Ada\'s draft rows').toHaveLength(0);
  const own = await asA.client.from('clarify_drafts').select('id').in('id', mine.map((d) => d.id));
  expect((own.data ?? []).length, 'control: Ada reads her own').toBeGreaterThan(0);
  // in the browser: Ben opens Ada's Mirror thread URL
  const root = (await admin.from('clarify_drafts').select('thread_root_id').eq('owner_id', a.user.id).not('thread_root_id', 'is', null).limit(1).single()).data?.thread_root_id;
  await pb.goto(`/chats/c/${mirrorA}${root ? `?thread=${root}` : ''}`);
  await pb.waitForTimeout(5000);
  await expect(pb.getByText(`edited ${RUN}`)).toHaveCount(0);
  await expect(pb.getByText(`We should open a second shop ${RUN}`)).toHaveCount(0);
  await shoot(pb, '20-second-account-sees-nothing');
});

// Below: steps that need a typed answer in a story thread (clarify_message on TEST must carry P1632's routing).
let tickDraftText = '';

test('Share a Story from the feed: story first; a pasted conversation gives a tick list with nothing ticked; one tick drafts only from it', async () => {
  await shareStoryFromFeed(pb);
  await expect(thread(pb)).toBeVisible({ timeout: 30_000 });
  await expect(thread(pb).getByText('What happened? Tell me in your own words, or upload a file.')).toBeVisible({ timeout: 15_000 });
  await expect(thread(pb).getByRole('link', { name: 'Write it myself' })).toHaveCount(0);
  await shoot(pb, '05-share-story-question');
  const anna = `Anna: STUB-REASON I moved our standup to async notes ${RUN}`;
  const bob = `Bob: STUB-REASON Then nobody read the notes for a month ${RUN}`;
  const ticks = await pasteForTicks(pb, `${anna}\nBob: STUB-REASON That was a mistake\n${anna.replace('Anna: STUB-REASON ', 'Anna: STUB-REASON Later ')}\n${bob}`, 'tick-one', benPoints[1]);
  await expect(thread(pb).getByText('Which of these did you say? I use only the lines you tick.')).toBeVisible();
  const boxes = ticks.getByRole('checkbox');
  expect(await boxes.count()).toBeGreaterThan(1);
  for (const c of await boxes.all()) await expect(c, 'nothing is ticked beforehand').not.toBeChecked();
  await expect(ticks.getByRole('button', { name: 'None of these' })).toBeVisible();
  await shoot(pb, '06-tick-list-nothing-ticked');
  await ticks.getByRole('checkbox', { name: /^.STUB-REASON I moved our standup/ }).click();
  await expect(ticks.getByRole('button', { name: 'Draft my story' })).toBeVisible();
  await shoot(pb, '07-tick-list-one-ticked');
  await ticks.getByRole('button', { name: 'Draft my story' }).click();
  const story = latestStory(pb);
  await expect(story).toBeVisible({ timeout: 30_000 });
  tickDraftText = (await story.getByTestId('clarify-story-text').innerText()).trim();
  expect(tickDraftText).toContain('I moved our standup to async notes');
  expect(tickDraftText, 'the story uses only the ticked line').not.toContain('nobody read the notes');
  expect(tickDraftText).not.toContain('That was a mistake');
  await shoot(pb, '08-story-from-ticked-line');
});

test('publishing a story Public shows the warning; Go back publishes nothing; confirm publishes', async () => {
  const card = latestStory(pb);
  const id = await draftIdOf(card);
  // a story started from a story button starts Public (spec section 3)
  await expect(card.getByRole('button', { name: 'Public' })).toBeVisible();
  await thread(pb).getByTestId(`clarify-publish-${id}`).click();
  const dialog = pb.getByRole('alertdialog').or(pb.getByRole('dialog')).filter({ hasText: 'Publish this story for everyone?' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Anyone can read it.');
  await shoot(pb, '09-public-story-warning');
  await dialog.getByRole('button', { name: 'Go back' }).click();
  expect((await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, 'Go back publishes nothing').toBeNull();
  await thread(pb).getByTestId(`clarify-publish-${id}`).click();
  await dialog.getByRole('button', { name: 'Publish' }).click();
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { timeout: 20_000 }).toBeTruthy();
  const sid = (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id;
  expect((await admin.from('stories').select('visibility').eq('id', sid).single()).data!.visibility).toBe('public');
  await shoot(pb, '10-public-story-published');
});

test('ticking none of the lines makes the Mirror ask', async () => {
  const ticks = await pasteForTicks(pb, `Anna: STUB-REASON We cut the budget ${RUN}\nBob: STUB-REASON Hiring stopped ${RUN}\nAnna: STUB-REASON Then we lost the client`, 'tick-none', benPoints[2]);
  await ticks.getByRole('button', { name: 'None of these' }).click();
  await expect(thread(pb).getByText('Then I use none of them. How did you come to see it that way? Answer in your own words, or stop here.')).toBeVisible({ timeout: 20_000 });
  await shoot(pb, '11-none-ticked-question');
});

test('"+ Add a story" answer: the story is locked to the public partner; then an existing story makes the Mirror show it and refuse a typed message without losing it', async () => {
  await addStoryOnPoint(pa, pointB);
  await answerInThread(pa, `I tried a four day week at my last job ${RUN} and output held.`);
  const story = latestStory(pa);
  await expect(story).toBeVisible({ timeout: 30_000 });
  const vis = story.getByRole('button', { name: /^(Private|Public)$/ });
  if (await vis.count()) {
    await expect(vis.first(), 'the partner is public: the story is locked Public').toHaveText(/Public/);
    await expect(vis.first()).toBeDisabled();
  }
  await shoot(pa, '15-add-story-draft-locked');
  const id = await draftIdOf(story);
  await thread(pa).getByTestId(`clarify-publish-${id}`).click();
  const dialog = pa.getByRole('alertdialog').or(pa.getByRole('dialog')).filter({ hasText: 'Publish this story for everyone?' });
  await dialog.getByRole('button', { name: 'Publish' }).click();
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { timeout: 20_000 }).toBeTruthy();

  // again: the point page now shows Ada's own story instead of "+ Add a story" (the shipped card rule)
  await pa.goto(`/point/${pointB}`);
  await expect(pa.getByRole('button', { name: /Expand story by P1632 Ada/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(pa.getByRole('button', { name: /Add a story/ }), 'no second "+ Add a story" for the same person').toHaveCount(0);
  // a stale second tab still presses: the app's own start call answers existing_story with a thread; the Mirror shows the story and drafts nothing
  const again = (await asA.client.rpc('clarify_start_story', { p_kind: 'for_point', p_point: pointB, p_story: null, p_doc: null })).data as Record<string, string>;
  expect(again.status).toBe('existing_story');
  expect(again.thread_root_id, 'the answer names a thread to open').toBeTruthy();
  await pa.goto(`/chats/c/${again.mirror_conversation_id}/t/${again.thread_root_id}`);
  await expect(pa.getByTestId('clarify-existing-story').first()).toBeVisible({ timeout: 30_000 });
  await shoot(pa, '16-existing-story-shown');
  const typed = `Another story attempt ${RUN}`;
  const box = clarifyBox(pa);
  if (await box.count()) {
    await box.fill(typed);
    await box.press('Enter');
    await pa.waitForTimeout(2000);
    await expect(box, 'the typed text is not lost').toHaveValue(typed);
    await shoot(pa, '17-existing-story-typed-refused');
  } else {
    test.info().annotations.push({ type: 'note', description: 'no composer shown under an existing story' });
  }
});

test('BUG CHECK: a pasted conversation answered to Share a Story gives a tick list', async () => {
  expect(pasteMisses, `pasted conversations that came back as a plain point draft: ${pasteMisses.join('; ')}`).toEqual([]);
});

test('BUG REPRO: a Share a Story answer on a Mirror that already holds an earlier message uses only the answer\'s lines', async () => {
  // Ada's Mirror still holds the first test's message, which carries a reason line (STUB-REASON)
  await shareStoryFromFeed(pa);
  await expect(thread(pa).getByText('What happened? Tell me in your own words, or upload a file.')).toBeVisible({ timeout: 30_000 });
  await answerInThread(pa, `Anna: STUB-REASON We hired two juniors ${RUN}\nBob: STUB-REASON They left in a month ${RUN}\nAnna: STUB-REASON I would do it again`);
  await expect(thread(pa).locator('[data-testid^="clarify-ticks-"]').or(thread(pa).getByRole('article')).first()).toBeVisible({ timeout: 30_000 });
  await shoot(pa, '21-bug-share-story-uses-earlier-message');
  const text = await thread(pa).innerText();
  expect.soft(text, 'the draft must not use the earlier, unrelated Mirror message').not.toContain(`Remote work beats the office ${RUN}`);
  expect.soft(await thread(pa).locator('[data-testid^="clarify-ticks-"]').count(), 'a pasted conversation gives a tick list').toBeGreaterThan(0);
});

const guessList = (p: Page) => thread(p).getByTestId('clarify-guesses');

test('GUESS: "+ Add a story" on a point shows up to 3 guesses; a tap takes the guess and drafts at once (decision 29); publish', async () => {
  await addStoryOnPoint(pa, benPoints[1]);
  await expect(guessList(pa)).toBeVisible({ timeout: 30_000 });
  await expect(guessList(pa).getByText('Is it one of these?'), 'guesses carry no label').toHaveCount(0);
  const n = await guessList(pa).getByTestId('clarify-guess').count();
  expect(n).toBeGreaterThan(0);
  expect(n).toBeLessThanOrEqual(3);
  await expect(latestStory(pa), 'no instant story draft').toHaveCount(0);
  await expect(thread(pa).getByRole('link', { name: 'Write it myself' })).toHaveCount(0);
  await shoot(pa, '22-guesses-add-story');
  const g = guessList(pa).getByTestId('clarify-guess').first();
  const text = (await g.innerText()).trim();
  await g.click();
  // decision 29: the tap is the answer. Nothing is copied into the box; the story is drafted from the guess
  await expect(clarifyBox(pa), 'the box stays empty for the owner\'s own words').toHaveValue('');
  const story = latestStory(pa);
  await expect(story).toBeVisible({ timeout: 30_000 });
  await expect(clarifyBox(pa)).toHaveValue('');
  await expect(thread(pa).getByText(text).first(), 'the guess is posted as the owner\'s answer').toBeVisible();
  const id = await draftIdOf(story);
  await shoot(pa, '24-story-from-guess');
  await thread(pa).getByTestId(`clarify-publish-${id}`).click();
  const dialog = pa.getByRole('alertdialog').or(pa.getByRole('dialog')).filter({ hasText: 'Publish this story for everyone?' });
  await dialog.getByRole('button', { name: 'Publish' }).click();
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { timeout: 20_000 }).toBeTruthy();
  const picked = (await admin.from('clarify_drafts').select('guess_picked').eq('owner_id', a.user.id).not('guess_picked', 'is', null)).data ?? [];
  expect(picked.length, 'the pick is recorded on the guess row').toBeGreaterThan(0);
});

test('GUESS: typing your own answer while guesses load still works', async () => {
  await addStoryOnPoint(pa, benPoints[2]);
  const box = clarifyBox(pa);
  await expect(box).toBeEditable({ timeout: 15_000 });
  const own = `My own words while guessing ${RUN}`;
  await box.fill(own);
  await box.press('Enter');
  const story = latestStory(pa);
  await expect(story).toBeVisible({ timeout: 30_000 });
  await expect(story).toContainText('My own words while guessing');
  await expect(guessList(pa)).toHaveCount(0);
  await shoot(pa, '25-own-answer-during-guesses');
});

test('GUESS: publishing a point from a chat press shows guesses under the story question (place A)', async () => {
  const ver = (await admin.from('profiles').select('is_verified').eq('id', a.user.id).single()).data;
  expect(ver?.is_verified, 'the e2e user is verified (createTestUser sets it)').toBe(true);
  const msg = `STUB-TOPICS Meetings should end early ${RUN} | STUB-REASON I ran meetings that way for a year | STUB-ASK`; // STUB-ASK: the story step answers "ask", the founder's real case
  await openMirror(pa, mirrorA);
  await sendInMirror(pa, msg);
  await pressClarifyOn(pa, msg);
  const point = thread(pa).getByRole('article', { name: /Draft point/ }).last();
  await expect(point).toBeVisible({ timeout: 30_000 });
  await point.getByRole('button', { name: 'Agree', exact: true }).locator('visible=true').first().click();
  const publish = thread(pa).getByRole('button', { name: 'Publish', exact: true }).last();
  await expect(publish).toBeEnabled({ timeout: 10_000 });
  await publish.click();
  const dlg = pa.getByRole('alertdialog').or(pa.getByRole('dialog')).getByRole('button', { name: /^(Publish|Make public)$/ });
  await dlg.first().click({ timeout: 3000 }).catch(() => {});
  await expect(thread(pa).getByText(/^Published\./).first()).toBeVisible({ timeout: 30_000 });
  // the publish closes the panel on the new card; opening the thread again is a read, which starts the queued guess run
  if (!(await thread(pa).isVisible())) await pa.getByRole('button', { name: /\d+ repl/ }).last().click();
  await expect(guessList(pa)).toBeVisible({ timeout: 30_000 });
  await expect(guessList(pa).getByText('Is it one of these?'), 'guesses carry no label').toHaveCount(0);
  expect(await guessList(pa).getByTestId('clarify-guess').count()).toBeGreaterThan(0);
  await shoot(pa, '27-publish-point-guesses-place-a');
  // decision 29 at place A: a tap takes the guess and the story is drafted at once, with the box left empty
  await guessList(pa).getByTestId('clarify-guess').first().click();
  await expect(clarifyBox(pa)).toHaveValue('');
  await expect(latestStory(pa)).toBeVisible({ timeout: 30_000 });
  await shoot(pa, '28-place-a-guess-taken');
});

// decision 31: the chat point card's "+ Add a story" is the feed card's: the Mirror, the point on top, guesses, a tap drafts, Publish puts the story under the card
test('"+ Add a story" on a chat point card opens the Mirror with that point as the fixed partner; the story lands under the card', async () => {
  const claim = `Short emails get answers ${RUN}`;
  const msg = `STUB-TOPICS ${claim} | STUB-REASON I tried it for a month`;
  await openMirror(pa, mirrorA);
  await sendInMirror(pa, msg);
  await pressClarifyOn(pa, msg);
  const draft = thread(pa).getByRole('article', { name: /Draft point/ }).last();
  await expect(draft).toBeVisible({ timeout: 30_000 });
  await draft.getByRole('button', { name: 'Agree', exact: true }).locator('visible=true').first().click();
  const publish = thread(pa).getByRole('button', { name: 'Publish', exact: true }).last();
  await expect(publish).toBeEnabled({ timeout: 10_000 });
  await publish.click();
  await pa.getByRole('alertdialog').or(pa.getByRole('dialog')).getByRole('button', { name: /^(Publish|Make public)$/ }).first().click({ timeout: 3000 }).catch(() => {});
  await expect(thread(pa).getByText(/^Published\./).first()).toBeVisible({ timeout: 30_000 });
  // the card in the chat itself (the Mirror main chat), not the draft in the thread
  await openMirror(pa, mirrorA);
  const card = pa.getByRole('log', { name: 'Messages' }).getByTestId('attachment-point').filter({ hasText: claim.slice(0, 20) }).last();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const add = card.getByRole('button', { name: /Add a story/ }).or(card.getByRole('link', { name: /Add a story/ })).first();
  await expect(add).toBeVisible({ timeout: 30_000 });
  await add.click();
  await expect(pa.getByText('Visible to you and everyone who can read this card.'), 'the old chat story dialog does not open').toHaveCount(0);
  await expect(thread(pa)).toBeVisible({ timeout: 30_000 });
  // the owner stays in the chat the card is in: the Mirror's thread is its side panel (?clarify=), never the Mirror's own thread page
  await expect(pa).toHaveURL(new RegExp(`/chats/c/${mirrorA}\\?(.*&)?clarify=`));
  await expect(thread(pa).getByTestId('clarify-partner'), 'the point is on top').toContainText(claim.slice(0, 20));
  await expect(guessList(pa)).toBeVisible({ timeout: 30_000 });
  await shoot(pa, '29-chat-card-add-story');
  await guessList(pa).getByTestId('clarify-guess').first().click();
  const story = latestStory(pa);
  await expect(story).toBeVisible({ timeout: 30_000 });
  const id = await draftIdOf(story);
  await expect(thread(pa).getByTestId(`clarify-publish-${id}`), 'the thread knows its chat card').toContainText('Publish to chat');
  await thread(pa).getByTestId(`clarify-publish-${id}`).click();
  await pa.getByRole('alertdialog').or(pa.getByRole('dialog')).filter({ hasText: 'Publish this story for everyone?' }).getByRole('button', { name: 'Publish' }).click({ timeout: 3000 }).catch(() => {});
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { timeout: 20_000 }).toBeTruthy();
  await openMirror(pa, mirrorA);
  await expect(card, 'the story is under the card').toContainText(/1 story|Your story/, { timeout: 30_000 });
  const under = card.locator('button').filter({ hasText: /^(1 story|Your story)$/ }).first();
  if ((await under.getAttribute('aria-expanded')) !== 'true') await under.click();
  await shoot(pa, '30-chat-card-story-under', card);
});

test('GUESS: "+ Add a point" on a story: guesses or a question, never an instant point draft', async () => {
  const pub = (await admin.from('clarify_drafts').select('published_story_id').eq('owner_id', a.user.id).not('published_story_id', 'is', null).limit(1)).data ?? [];
  expect(pub.length, 'Ada has a published story').toBeGreaterThan(0);
  // the story page opens its own inline form by design; the Mirror path is the profile's story card (storyPress 'profile')
  await pa.goto(`/p/${a.user.id}`);
  const add = pa.getByRole('button', { name: /Add a point/ }).or(pa.getByRole('link', { name: /Add a point/ })).first();
  await expect(add).toBeVisible({ timeout: 30_000 });
  await add.click();
  await expect(thread(pa)).toBeVisible({ timeout: 20_000 });
  await expect(guessList(pa).or(thread(pa).getByText(/\?$/).last()).first()).toBeVisible({ timeout: 30_000 });
  await pa.waitForTimeout(3000);
  await expect(thread(pa).getByRole('article', { name: /Draft point/ }), 'no instant point draft').toHaveCount(0);
  await expect(thread(pa).getByRole('link', { name: 'Write it myself' })).toHaveCount(0);
  await shoot(pa, '26-add-point-on-story');
});

// AC "Publishing twice quickly, from two tabs, or with the network cut and retried, makes one story."
/** After a point is published the press reads the recent conversation too, so earlier tests' messages decide whether the Mirror
 * drafts the story at once or offers guesses (a tap drafts it). Either way is a story draft; which one came is recorded. */
async function storyDraftAfterPublish(p: Page) {
  const guess = guessList(p).getByTestId('clarify-guess').first();
  await expect(latestStory(p).or(guess).first(), 'a story draft or guesses after the point was published').toBeVisible({ timeout: 30_000 });
  const viaGuess = !(await latestStory(p).isVisible());
  test.info().annotations.push({ type: 'story arrived', description: viaGuess ? 'as guesses: tapped the first' : 'drafted at once' });
  if (viaGuess) await guess.click({ timeout: 5000 });
  await expect(latestStory(p)).toBeVisible({ timeout: 30_000 });
}

async function freshStoryDraft(p: Page, tag: string): Promise<{ id: string; pointId: string }> {
  const msg = `STUB-TOPICS Repeat publish claim ${tag} ${RUN} | STUB-REASON I watched it happen ${tag}`;
  await openMirror(p, mirrorA);
  await sendInMirror(p, msg);
  await pressClarifyOn(p, msg);
  const point = thread(p).getByRole('article', { name: /Draft point/ });
  await expect(point).toBeVisible({ timeout: 30_000 });
  await point.getByRole('button', { name: 'Agree', exact: true }).locator('visible=true').first().click();
  const publish = thread(p).getByRole('button', { name: 'Publish', exact: true }).first();
  await expect(publish).toBeEnabled({ timeout: 10_000 });
  await publish.click();
  // The press reads the recent conversation too, so earlier tests' messages decide whether the reason is found: the Mirror then
  // drafts the story at once, or offers guesses (a tap drafts it). Either way is a story draft; how it arrives is not under test here.
  await storyDraftAfterPublish(p);
  const id = await draftIdOf(latestStory(p));
  const pointId = (await admin.from('clarify_drafts').select('link_point_id').eq('id', id).single()).data!.link_point_id as string;
  expect(pointId, 'the story draft is linked to the published point').toBeTruthy();
  return { id, pointId };
}
const storiesOfA = async () => (await admin.from('stories').select('id', { count: 'exact', head: true }).eq('author_id', a.user.id)).count ?? -1;
const storiesOnPoint = async (pointId: string) => (await admin.from('story_points').select('story_id').eq('point_id', pointId)).data?.length ?? -1;

test('a story published by a double click and from a second tab at the same moment is one story', async () => {
  const { id, pointId } = await freshStoryDraft(pa, 'tabs');
  const p2 = await ctxA.newPage();
  await setTestSession(p2, a.email);
  await p2.goto(pa.url());
  const b1 = thread(pa).getByTestId(`clarify-publish-${id}`);
  const b2 = thread(p2).getByTestId(`clarify-publish-${id}`);
  await expect(b2, 'the same draft is open in the second tab').toBeVisible({ timeout: 30_000 });
  const before = await storiesOfA();
  await Promise.all([b1.dblclick(), b2.click()]);
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { timeout: 20_000 }).toBeTruthy();
  await pa.waitForTimeout(3000); // let any late second call land before counting
  expect(await storiesOfA(), 'one story for three presses').toBe(before + 1);
  expect(await storiesOnPoint(pointId), 'one story linked to the point').toBe(1);
  await p2.close();
});

test('Publish whose answer is lost on the way back, pressed again, is one story', async () => {
  const { id, pointId } = await freshStoryDraft(pa, 'network');
  const before = await storiesOfA();
  let cut = 0;
  await pa.route('**/rest/v1/rpc/clarify_story_publish', async (route) => {
    if (cut === 0) { cut += 1; await route.fetch(); await route.abort('failed'); return; } // the server did the work; the browser never hears back
    await route.continue();
  });
  const publish = thread(pa).getByTestId(`clarify-publish-${id}`);
  await publish.click();
  await expect.poll(() => cut, { message: 'the first Publish reached the server', timeout: 15_000 }).toBe(1);
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { message: 'the server published on the first call', timeout: 15_000 }).toBeTruthy();
  // the owner saw no success and presses again, if the button still offers it
  const offered = (await publish.isVisible()) && (await publish.isEnabled());
  test.info().annotations.push({ type: 'after the lost answer', description: offered ? 'Publish still offered: pressed again' : 'Publish no longer offered (the thread read the server)' });
  if (offered) await publish.click();
  await pa.waitForTimeout(3000);
  await pa.unroute('**/rest/v1/rpc/clarify_story_publish');
  expect(await storiesOfA(), 'one story after the retry').toBe(before + 1);
  expect(await storiesOnPoint(pointId), 'one story linked to the point').toBe(1);
  await shoot(pa, '31-publish-retried-after-lost-answer');
});

// AC "A point and its story ... on the feed, profile, story page, point page and Mirror thread each shows the other in its '1 point' / '1 story' expander."
// Point first here; story first is the Share a Story test above. The expander's name differs by surface and viewer ("1 story", "Your story", "1 point").
const EXPANDER = /^(1 point|1 story|Your story|Their story)$/;
// the nearest ancestor holding a button LABELLED as an expander (a card's menu trigger also carries aria-expanded, so that attribute cannot scope it)
const EXPANDER_XPATH = ['1 point', '1 story', 'Your story', 'Their story'].map((l) => `normalize-space(.)='${l}'`).join(' or ');
const cardOf = (p: Page, text: string) => p.getByText(text, { exact: false }).first().locator(`xpath=ancestor::*[.//button[${EXPANDER_XPATH}]][1]`);
/** `page`: a page that shows one item (point page, story page), where the expander can sit outside the item's card (the point page puts it in the author's row). */
async function expanderShows(p: Page, where: string, ownText: string, otherText: string, page = false) {
  await expect(p.getByText(ownText, { exact: false }).first(), `${where}: the item is shown`).toBeVisible({ timeout: 30_000 });
  const card = page ? p.locator('body') : cardOf(p, ownText);
  // the card expander carries aria-expanded; the point page's position-row toggle carries aria-controls instead: match by label
  const btn = card.locator('button').filter({ hasText: EXPANDER }).first();
  await expect(btn, `${where}: the expander`).toBeVisible({ timeout: 30_000 });
  // cardOf climbs to the nearest ancestor holding an expander; one expander means it stopped at this card, not at the list around it
  if (!page) await expect(card.locator('button').filter({ hasText: EXPANDER }), `${where}: the card holds one expander`).toHaveCount(1);
  // a click before the card is interactive can be lost: open it until the other half shows
  await expect(async () => {
    if ((await btn.getAttribute('aria-expanded')) !== 'true') await btn.click({ timeout: 3000 });
    await expect(card.getByText(otherText, { exact: false }).first()).toBeVisible({ timeout: 3000 });
  }, `${where}: the expander shows the other half`).toPass({ timeout: 20_000 });
}

test('a public point and its story, published one after the other, each show the other in its expander on every surface', async () => {
  const phrase = `Expander pair ${RUN}`;
  const pid = await publishPublicPoint(pa, mirrorA, a, phrase, ` | STUB-REASON I lived the expander pair ${RUN}`);
  await storyDraftAfterPublish(pa);
  const card = latestStory(pa);
  const id = await draftIdOf(card);
  // the stub's story repeats the point's words; give the story its own so each half is told apart
  await thread(pa).getByTestId(`clarify-edit-${id}`).click();
  await thread(pa).getByTestId('clarify-story-editor-text').fill(`Edited story of the expander pair ${RUN}, in my own words.`);
  await thread(pa).getByTestId('clarify-story-editor-save').click();
  await expect(thread(pa).getByTestId('clarify-story-text').last()).toContainText(`Edited story of the expander pair ${RUN}`, { timeout: 15_000 });
  await thread(pa).getByTestId(`clarify-publish-${id}`).click();
  await pa.getByRole('alertdialog').or(pa.getByRole('dialog')).getByRole('button', { name: /^Publish/ }).first().click({ timeout: 5000 }).catch(() => {});
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { timeout: 20_000 }).toBeTruthy();
  const sid = (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id as string;
  const statement = (await admin.from('points').select('statement').eq('id', pid).single()).data!.statement as string;
  const content = (await admin.from('stories').select('content, visibility').eq('id', sid).single()).data!;
  expect(content.visibility, 'the second half took the point\'s visibility').toBe('public');
  const pointText = statement.slice(0, 40);
  const storyText = (content.content as string).slice(0, 40);
  // the Mirror thread: the published point's expander and the story's, inside the Thread panel
  const tp = thread(pa).locator('button[aria-expanded]').filter({ hasText: /^1 story$/ }).last();
  await expect(tp, 'Mirror thread: the point reads "1 story"').toBeVisible({ timeout: 30_000 });
  const ts = thread(pa).locator('[data-card="story"]').last().locator('button[aria-expanded]').filter({ hasText: /^1 point$/ });
  await expect(ts, 'Mirror thread: the story reads "1 point"').toBeVisible();
  await expandersOnEverySurface(pa, pid, sid, pointText, storyText, true);
});

/** The point page, the story page, the profile and the feed (both tabs each): each half's expander shows the other. */
async function expandersOnEverySurface(p: Page, pid: string, sid: string, pointText: string, storyText: string, shots: boolean) {
  const pointsTab = () => p.getByRole('tab', { name: /^Points/ }).or(p.getByRole('button', { name: /^Points \(/ })).first().click();
  await p.goto(`/point/${pid}`);
  await expanderShows(p, 'point page', pointText, storyText, true);
  if (shots) await shoot(p, '32-point-page-shows-its-story', p.getByText(storyText, { exact: false }).first());
  await p.goto(`/story/${sid}`);
  await expanderShows(p, 'story page', storyText, pointText, true);
  if (shots) await shoot(p, '33-story-page-shows-its-point', p.getByText(pointText, { exact: false }).first());
  await p.goto(`/p/${a.slug}`);
  await expanderShows(p, 'profile (Stories tab, the default)', storyText, pointText);
  await pointsTab();
  await expanderShows(p, 'profile (Points tab)', pointText, storyText);
  await p.goto('/feed');
  await expanderShows(p, 'feed (Stories tab, the default)', storyText, pointText);
  if (shots) await shoot(p, '34-feed-story-shows-its-point', cardOf(p, storyText).getByText(pointText, { exact: false }).first());
  await pointsTab();
  await expanderShows(p, 'feed (Points tab)', pointText, storyText);
  // no shoot() here: at 320 px the Points tab's sort row (P1337 "Latest") overflows by 41 px, older than P1632 and filed as INBOX-475
}

test('story first: a public story and then its point, published one after the other, each show the other in its expander on every surface', async () => {
  const phrase = `Story first pair ${RUN}`;
  await shareStoryFromFeed(pa);
  await answerInThread(pa, `STUB-TOPICS ${phrase} | STUB-REASON I lived the story first pair ${RUN}`);
  // Share a Story finds both: the story comes first, the point waits unseen until the story is published (SQL p1632_flow)
  const card = latestStory(pa);
  await expect(card, 'the story is drafted first').toBeVisible({ timeout: 30_000 });
  await expect(thread(pa).getByRole('article', { name: /Draft point/ }), 'the point waits unseen').toHaveCount(0);
  const id = await draftIdOf(card);
  await thread(pa).getByTestId(`clarify-edit-${id}`).click();
  await thread(pa).getByTestId('clarify-story-editor-text').fill(`Edited story of the story first pair ${RUN}, in my own words.`);
  await thread(pa).getByTestId('clarify-story-editor-save').click();
  await expect(thread(pa).getByTestId('clarify-story-text').last()).toContainText(`Edited story of the story first pair ${RUN}`, { timeout: 15_000 });
  await thread(pa).getByTestId(`clarify-publish-${id}`).click();
  await pa.getByRole('alertdialog').or(pa.getByRole('dialog')).filter({ hasText: 'Publish this story for everyone?' }).getByRole('button', { name: 'Publish' }).click({ timeout: 5000 });
  await expect.poll(async () => (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id, { timeout: 20_000 }).toBeTruthy();
  const sid = (await admin.from('clarify_drafts').select('published_story_id').eq('id', id).single()).data!.published_story_id as string;
  // then the point is offered, linked to the story and locked to its visibility
  const point = thread(pa).getByRole('article', { name: /Draft point/ }).last();
  await expect(point, 'the point is offered after the story').toBeVisible({ timeout: 30_000 });
  const pdid = await point.getAttribute('data-testid').then((t) => (t ?? '').replace('clarify-draft-', ''));
  const prow = (await admin.from('clarify_drafts').select('kind, visibility, visibility_locked, link_story_id, state').eq('id', pdid).maybeSingle()).data;
  expect(prow, 'the offered point is the story\'s second half: linked, Public, locked').toMatchObject({ kind: 'point', visibility: 'public', visibility_locked: true, link_story_id: sid });
  test.info().annotations.push({ type: 'second half', description: `draft ${pdid}: ${JSON.stringify(prow)}; card says: ${(await point.innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ').slice(0, 160)}` });
  await point.getByRole('button', { name: 'Agree', exact: true }).locator('visible=true').first().click();
  const confirm = pa.getByRole('alertdialog').or(pa.getByRole('dialog')).getByRole('button', { name: /^(Make public|Publish)$/ });
  // the draft holds a private points row from the start (the held point, P1631) and Publish writes a public one, as publishPublicPoint reads it:
  // a second half published Private never appears here, so the wait below fails on that
  const published = async () => (await admin.from('points').select('id, visibility').eq('first_validator_id', a.user.id).eq('visibility', 'public').ilike('statement', `%${phrase}%`)).data?.[0];
  await expect(async () => {
    if (await confirm.first().isVisible()) await confirm.first().click({ timeout: 3000 }).catch(() => {});
    else if (!(await published())) await thread(pa).getByTestId(`clarify-publish-${pdid}`).click({ timeout: 3000 });
    await confirm.first().waitFor({ timeout: 3000 }).then(() => confirm.first().click({ timeout: 3000 })).catch(() => {});
    expect(await published(), 'the point is published with the story\'s visibility, Public').toBeTruthy();
  }).toPass({ timeout: 40_000 });
  const pt = (await published())!;
  const linked = (await admin.from('story_points').select('point_id').eq('story_id', sid)).data ?? [];
  expect(linked.map((l) => l.point_id), 'the story and its point are linked').toContain(pt.id);
  const statement = (await admin.from('points').select('statement').eq('id', pt.id).single()).data!.statement as string;
  const content = (await admin.from('stories').select('content').eq('id', sid).single()).data!.content as string;
  // the Mirror thread, as in the point-first order: the published story reads "1 point", the published point "1 story".
  // Publishing the point closes the thread and shows the posted card (P1631), so the thread is opened again by its own address
  const root = (await admin.from('clarify_drafts').select('thread_root_id').eq('id', pdid).single()).data!.thread_root_id as string;
  const conv = (await admin.from('chat_messages').select('conversation_id').eq('id', root).single()).data!.conversation_id as string;
  await pa.goto(`/chats/c/${conv}/t/${root}`);
  const storyCard = thread(pa).locator('[data-card="story"]').last();
  await expect(storyCard.locator('button[aria-expanded]').filter({ hasText: /^1 point$/ }), 'Mirror thread: the story reads "1 point"').toBeVisible({ timeout: 30_000 });
  await storyCard.locator('button[aria-expanded]').filter({ hasText: /^1 point$/ }).click();
  await expect(storyCard.getByTestId('story-linked-points').getByText(statement.slice(0, 40), { exact: false }), 'Mirror thread: the story opens its own point').toBeVisible({ timeout: 15_000 });
  await expect(thread(pa).locator('button[aria-expanded]').filter({ hasText: /^1 story$/ }).last(), 'Mirror thread: the point reads "1 story"').toBeVisible({ timeout: 30_000 });
  await expandersOnEverySurface(pa, pt.id, sid, statement.slice(0, 40), content.slice(0, 40), false);
});
