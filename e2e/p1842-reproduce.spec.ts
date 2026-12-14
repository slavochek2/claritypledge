/**
 * P1842: a reader who answers a public letter and then signs up with Google must have the answers
 * saved. They used to bounce between /signup and /letter/:id/confirm forever, with nothing stored.
 *
 * Google itself cannot be driven here. The return is the same one Google makes: the session arrives
 * through /auth/callback with the sign-up page's redirect, in the tab that holds the draft.
 */
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, type TestUser } from './helpers/test-user';
import { generateMagicLinkUrl } from './helpers/email-link';
import { createTestStory, deleteTestStory } from './helpers/test-story';
import { createTestPoint, deleteTestPoint } from './helpers/test-point';
import {
  createTestDoc, createTestLetter, createTestStorySnapshot, deleteTestLetter, getTestStoryVersionId, sealTestLetter,
} from './helpers/test-letter';

test.describe.configure({ mode: 'default', timeout: 90_000 });

let sender: TestUser;
let reader: TestUser;
let storyId: string;
let pointId: string;
let docId: string;
let letterId: string;

const done = (page: Page) => page.getByText(/your answers are on their way to/i);

async function returnFromGoogle(page: Page, baseURL: string) {
  const callback = `${baseURL}/auth/callback?${new URLSearchParams({ source: 'signup', redirect: `/letter/${letterId}/confirm` })}`;
  await page.goto(await generateMagicLinkUrl(reader.email, callback));
}

/** The draft the reading page leaves in this tab when a signed-out reader finishes. */
async function leaveDraft(page: Page) {
  await page.goto('/about');
  await page.evaluate(([letter, story, point]) => {
    sessionStorage.setItem(`letter-response-draft-${letter}`, JSON.stringify({
      letterId: letter,
      ratings: [{ storyId: story, rating: 7 }],
      positions: [{ pointId: point, position: 'agree' }],
    }));
  }, [letterId, storyId, pointId] as const);
}

const draftInTab = (page: Page) => page.evaluate((id) => sessionStorage.getItem(`letter-response-draft-${id}`), letterId);

async function stored() {
  const { data: ratings } = await supabaseAdmin.from('story_verifications')
    .select('listener_rating, speaker_id').eq('story_id', storyId).eq('listener_id', reader.user.id);
  const { data: deliveries } = await supabaseAdmin.from('letter_deliveries')
    .select('id, status').eq('letter_id', letterId).eq('receiver_profile_id', reader.user.id);
  const { data: positions } = await supabaseAdmin.from('letter_point_responses')
    .select('point_id, position').in('delivery_id', (deliveries ?? []).map((d) => d.id));
  return { ratings, positions, statuses: deliveries?.map((d) => d.status) };
}

const saved = () => ({
  ratings: [{ listener_rating: 7, speaker_id: sender.user.id }],
  positions: [{ point_id: pointId, position: 'agree' }],
  statuses: ['completed'],
});

test.beforeEach(async () => {
  sender = await createTestUser({ name: 'P1842 Sender' });
  reader = await createTestUser({ name: 'P1842 Reader' });
  storyId = (await createTestStory(sender.user.id, { title: 'P1842', content: 'A story for the Google reader.' })).id;
  pointId = (await createTestPoint(sender.user.id, { statement: 'P1842 point' })).id;
  docId = (await createTestDoc(sender.user.id, 'P1842 Doc')).id;
  letterId = (await createTestLetter(sender.user.id, docId, { mode: 'one-to-many' })).id;
  await createTestStorySnapshot(letterId, storyId, await getTestStoryVersionId(storyId), {
    pointConfig: {
      storyTitle: 'P1842',
      storyText: 'A story for the Google reader.',
      points: [{ id: pointId, text: 'P1842 point', authorPosition: 'agree' }],
    },
  });
  await sealTestLetter(letterId);
});

test.afterEach(async () => {
  await supabaseAdmin.from('story_verifications').delete().eq('story_id', storyId);
  await deleteTestLetter(letterId);
  await deleteTestPoint(pointId);
  await deleteTestStory(storyId);
  await supabaseAdmin.from('clarity_docs').delete().eq('id', docId);
  await deleteTestUser(reader.user.id);
  await deleteTestUser(sender.user.id);
});

test('Google sign-up after a public letter saves the answers and ends on the letter', async ({ page, baseURL }) => {
  await leaveDraft(page);
  await returnFromGoogle(page, baseURL!);

  await expect(done(page)).toBeVisible({ timeout: 25_000 });
  expect(await stored()).toEqual(saved());
  expect(await draftInTab(page)).toBeNull();
});

test('a failed save says so, stops, keeps the answers, and a retry saves them', async ({ page, baseURL }) => {
  let refuse = true;
  let confirms = 0;
  let saves = 0;
  await page.route('**/rest/v1/rpc/create_letter_delivery', (route) => {
    if (route.request().method() === 'POST') saves += 1;
    return refuse ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"refused by the test"}' }) : route.continue();
  });
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/functions/v1/confirm-letter-response')) confirms += 1;
  });

  await leaveDraft(page);
  await returnFromGoogle(page, baseURL!);

  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText(/something went wrong saving your response/i)).toBeVisible();
  await expect(page.getByText('Your answers are still here.')).toBeVisible();
  const before = confirms + saves;
  await page.waitForTimeout(3000);
  expect(confirms + saves, 'the page must not keep trying on its own').toBe(before);
  await expect(page).toHaveURL(/\/signup/);
  expect(await draftInTab(page)).not.toBeNull();

  refuse = false;
  await retry.click();
  await expect(done(page)).toBeVisible({ timeout: 25_000 });
  expect(await stored()).toEqual(saved());
  expect(await draftInTab(page)).toBeNull();
});

test('signed in with nothing stored and no answers in this tab: the letter opens, no endless redirect', async ({ page, baseURL }) => {
  let confirms = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/functions/v1/confirm-letter-response')) confirms += 1;
  });

  await returnFromGoogle(page, baseURL!);

  await expect(page).toHaveURL(new RegExp(`/letter/${letterId}$`), { timeout: 25_000 });
  const before = confirms;
  await page.waitForTimeout(3000);
  expect(confirms, 'the page must not keep asking on its own').toBe(before);
  await expect(page).toHaveURL(new RegExp(`/letter/${letterId}$`));
});

test('a save that stored the rating but not the position is finished by the retry, without a second rating', async ({ page, baseURL }) => {
  let refuse = true;
  await page.route('**/rest/v1/letter_point_responses*', (route) =>
    refuse && route.request().method() === 'POST'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"refused by the test"}' })
      : route.continue());

  await leaveDraft(page);
  await returnFromGoogle(page, baseURL!);

  const retry = page.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeVisible({ timeout: 25_000 });
  expect(await stored()).toEqual({ ...saved(), positions: [] });

  refuse = false;
  await retry.click();
  await expect(done(page)).toBeVisible({ timeout: 25_000 });
  expect(await stored()).toEqual(saved());
});
