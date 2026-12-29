/**
 * P1287: an embedded point opens its stories on the reader's first click, on a cold load without `?expanded=true`, and keeps toggling.
 * The report (2026-09-09) said the card remounted and lost the click. The open/closed state is now kept in the history entry
 * (`useReturnState`), and the card does not remount: this test marks its element and finds the same one after every click.
 */
import { test, expect } from '@playwright/test';
import { createTestUser, deleteTestUser, type TestUser } from './helpers/test-user';
import { createTestPoint, createTestPosition, deleteTestPoint, type TestPoint } from './helpers/test-point';
import { createTestStory, linkStoryToPoint, deleteTestStory, type TestStory } from './helpers/test-story';
import { supabaseAdmin } from './helpers/supabase-admin';

const users: TestUser[] = [];
const stories: TestStory[] = [];
let point: TestPoint;

test.beforeAll(async () => {
  users.push(await createTestUser({ name: 'P1287 Embed' }), await createTestUser({ name: 'P1287 Second' })); // one story per author and point
  point = await createTestPoint(users[0].user.id, { statement: 'An embedded point opens its evidence on the first click' });
  for (const [i, u] of users.entries()) {
    const story = await createTestStory(u.user.id, { title: `P1287 title ${i}`, content: `P1287 story text number ${i}` });
    stories.push(story);
    await linkStoryToPoint(story.id, point.id);
  }
  // the reported point had video stories: opening one mounts a player, which is what was suspected of causing the remount
  const { error } = await supabaseAdmin.from('stories').update({ video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }).eq('id', stories[0].id);
  expect(error).toBeNull();
  await createTestPosition(point.id, users[0].user.id, 'agree');
});

test.afterAll(async () => {
  for (const s of stories) await deleteTestStory(s.id);
  if (point) await deleteTestPoint(point.id);
  for (const u of users) await deleteTestUser(u.user.id);
});

test.use({ storageState: { cookies: [], origins: [] } }); // signed out, like a blog reader

for (const settle of [0, 10_000]) {
  test(`in a frame, ${settle ? 'after the card has settled for 10 s' : 'at once'}: one click opens the stories, and it keeps toggling`, async ({ page, baseURL }) => {
    // Like the blog: the point sits in a frame, and the page around it sets the frame's height from the card's own messages.
    test.setTimeout(60_000);
    await page.setContent(`<script>addEventListener('message', (e) => { if (e.data?.type === 'claritypledge-embed-resize') document.getElementById('embed').height = e.data.height; });</script>
      <iframe id="embed" width="600" height="300" src="${baseURL}/point/${point.id}?embed=true"></iframe>`);
    const height = async () => Number(await page.locator('#embed').getAttribute('height'));
    const frame = page.frameLocator('#embed');
    const toggle = frame.getByRole('button', { name: /^(Expand|Collapse) linked stories$/ });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false', { timeout: 20_000 });
    await page.waitForTimeout(settle);
    await toggle.evaluate((el) => el.setAttribute('data-p1287', 'same element'));
    const closedHeight = await height();
    for (const open of [true, false, true]) {
      await toggle.click();
      await page.waitForTimeout(1_500); // a remount would throw the click away a moment later
      await expect(toggle).toHaveAttribute('aria-expanded', String(open));
      for (const i of [0, 1]) await expect(frame.getByText(`P1287 story text number ${i}`), `story ${i} (0 has a video)`).toHaveCount(open ? 1 : 0);
      await expect(toggle).toHaveAttribute('data-p1287', 'same element');
    }
    expect(await height()).toBeGreaterThan(closedHeight); // open at the end, and the frame followed
  });
}
