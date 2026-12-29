/** P1945 B: "Translate" under a story, with the translation service stubbed. Languages are switched on for this browser only (preview). */
import { expect, test, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestPoint, deleteTestPoint } from './helpers/test-point';
import { createTestStory, type TestStory } from './helpers/test-story';
import { supabaseAdmin } from './helpers/supabase-admin';
import { words } from './helpers/catalog-words';

let author: TestUser;
let story: TestStory;
test.beforeAll(async () => {
  author = await createTestUser({ name: 'Translated Author' });
  story = await createTestStory(author.user.id, { content: 'We checked it and found the gap.' });
});
test.afterAll(async () => { await deleteTestUser(author.user.id); });

const RUSSIAN = 'Мы проверили и нашли разрыв.';
async function reading(page: Page, answer: { status: number; body: object }, path = `/story/${story.id}`) {
  const asked: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/translate-content', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    asked.push(route.request().postDataJSON());
    return route.fulfill({ status: answer.status, headers: { 'access-control-allow-origin': '*' }, json: answer.body });
  });
  await page.addInitScript(() => {
    localStorage.setItem('cp_languages_preview', '1');
    localStorage.setItem('cp_language', JSON.stringify({ tag: 'ru', chosen: true }));
  });
  await page.goto(path);
  return asked;
}

test('translates on a tap, goes back to the original, and does not ask twice', async ({ page }) => {
  const asked = await reading(page, { status: 200, body: { text: RUSSIAN, language: 'en' } });
  await expect(page.getByText(story.content).first()).toBeVisible();
  await page.getByRole('button', { name: words('ru', 'Translate'), exact: true }).first().click();
  await expect(page.getByText(RUSSIAN).first()).toBeVisible();
  await expect(page.getByText(words('ru', 'Automatically translated.')).first()).toBeVisible();
  expect(asked).toEqual([{ kind: 'story', id: story.id, target: 'ru' }]); // the story by name, never its words
  await page.getByRole('button', { name: words('ru', 'See original') }).first().click();
  await expect(page.getByText(story.content).first()).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: words('ru', 'Translate'), exact: true }).first().click();
  await expect(page.getByText(RUSSIAN).first()).toBeVisible();
  expect(asked).toHaveLength(1);
});

test('says when the day is used up, and keeps the original', async ({ page }) => {
  await reading(page, { status: 429, body: { error: 'limit', until: 'day' } });
  await page.getByRole('button', { name: words('ru', 'Translate'), exact: true }).first().click();
  await expect(page.getByRole('alert').filter({ hasText: words('ru', "You've reached today's translations, try again tomorrow") })).toBeVisible();
  await expect(page.getByText(story.content).first()).toBeVisible();
});

test('a position taken while reading a translation is on the point itself, and the point keeps its words', async ({ page }) => {
  const reader = await createTestUser({ name: 'Position Reader' });
  const point = await createTestPoint(author.user.id, { statement: `Listening is work ${reader.user.id.slice(0, 8)}`, visibility: 'public' });
  try {
    await setTestSession(page, reader.email);
    const asked = await reading(page, { status: 200, body: { text: 'Слушать это труд', language: 'en' } }, `/point/${point.id}`);
    await page.getByRole('button', { name: words('ru', 'Translate'), exact: true }).first().click();
    await expect(page.getByText('Слушать это труд').first()).toBeVisible();
    await page.getByRole('button', { name: words('ru', 'Agree'), exact: true }).first().click();
    const taken = async () => (await supabaseAdmin.from('point_positions').select('point_id, position').eq('user_id', reader.user.id)).data;
    await expect.poll(taken, { timeout: 15_000 }).toEqual([{ point_id: point.id, position: 'agree' }]);
    expect(asked).toEqual([{ kind: 'point', id: point.id, target: 'ru' }]);
    expect((await supabaseAdmin.from('points').select('statement').eq('id', point.id).single()).data?.statement).toBe(point.statement);
  } finally {
    await deleteTestPoint(point.id); // it would stay without its author
    await deleteTestUser(reader.user.id);
  }
});

test('without the preview there is no language list, and what is written in Thai is not drawn with a new font', async ({ page }) => {
  const fonts: string[] = [];
  page.on('request', (r) => { if (/noto-sans/.test(r.url())) fonts.push(r.url()); });
  const lists = page.getByRole('combobox', { name: 'Language', exact: true });
  const thai = () => page.evaluate(() => document.fonts.load("20px 'Inter'", 'ภาษาไทย').then((faces) => faces.length));
  await page.goto('/privacy-policy');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
  await expect(lists).toHaveCount(0);
  await thai();
  expect(fonts).toEqual([]);
  // The same page with the preview has both, so the two lines above can fail.
  await page.evaluate(() => localStorage.setItem('cp_languages_preview', '1'));
  await page.reload();
  await expect(lists.first()).toBeVisible();
  await expect.poll(async () => { await thai(); return fonts.length; }).toBeGreaterThan(0);
});

test('without the preview there is no button', async ({ page }) => {
  await page.goto(`/story/${story.id}`);
  await expect(page.getByText(story.content).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Translate', exact: true })).toHaveCount(0);
});
