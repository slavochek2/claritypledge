/**
 * @file p1971-small-display-faults.spec.ts
 * P1971: text that broke, ran out of its box or said the same thing twice, measured in a real browser at the widths
 * where it was seen. Set P1971_SHOTS for pictures.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestStory, deleteTestStory } from './helpers/test-story';
import { createTestEvent, deleteTestEvent } from './helpers/test-event';

const shot = async (page: Page, name: string) => {
  if (process.env.P1971_SHOTS) await page.screenshot({ path: `${process.env.P1971_SHOTS}/${name}.png` });
};
/** How many lines an element's text is drawn on. */
const lines = (el: Locator) => el.evaluate((node) => {
  const range = document.createRange();
  range.selectNodeContents(node);
  return new Set([...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top / 4))).size;
});

test.describe('P1971: small display faults', () => {
  let user: TestUser;
  test.beforeEach(async () => { user = await createTestUser({ name: 'P1971 Person' }); });
  test.afterEach(async () => { if (user?.user?.id) await deleteTestUser(user.user.id); });

  for (const width of [320, 375]) {
    test(`event page at ${width}: the end time and its timezone stay together and inside the card`, async ({ page }) => {
      const start = new Date(Date.now() + 3 * 86_400_000);
      start.setUTCHours(18, 43, 0, 0); // two-digit hours in Los Angeles: the longest form
      const event = await createTestEvent(user.user.id, start, { title: 'P1971 event', timezone: 'America/Los_Angeles', location: 'A cafe' });
      try {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/events/${event.slug}`);
        const zone = page.getByText(/Los Angeles\)/).first();
        await expect(zone).toBeVisible({ timeout: 30_000 });
        await zone.scrollIntoViewIfNeeded();
        await shot(page, `event-${width}`);
        const box = await zone.evaluate((node) => {
          const line = node.closest('.flex.items-start')!;
          const range = document.createRange();
          range.selectNodeContents(line);
          const card = line.parentElement!;
          return { textRight: Math.max(...[...range.getClientRects()].map((r) => r.right)), cardRight: card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).paddingRight) };
        });
        expect(box.textRight).toBeLessThanOrEqual(box.cardRight + 1);
        // P1476: never split at the minus sign. P1833: the label starts on the end time's line.
        const together = page.getByText(/^\d+:43 [AP]M \(UTC\S+$/).first();
        expect(await lines(together)).toBe(1);
        await expect(page.getByRole('button', { name: 'Add to Calendar' })).toHaveCSS('height', '40px');
      } finally {
        await deleteTestEvent(event.id);
      }
    });

    test(`feed card at ${width}: the age stays on one line beside a long role`, async ({ page }) => {
      const role = 'I have lost partners. I help you keep yours.';
      const tag = `p1971${user.user.id.slice(0, 8)}`;
      const story = await createTestStory(user.user.id, { title: 'P1971', content: `P1971 story #${tag}`, tags: [tag] });
      try {
        const named = await supabaseAdmin.from('profiles').update({ role }).eq('id', user.user.id);
        expect(named.error).toBeNull();
        // Old enough to read "2mo ago": "Today" is one word and cannot break.
        const aged = await supabaseAdmin.from('stories').update({ created_at: new Date(Date.now() - 70 * 86_400_000).toISOString() }).eq('id', story.id);
        expect(aged.error).toBeNull();
        await setTestSession(page, user.email);
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/feed?tag=${tag}`);
        const meta = page.getByText(role).first();
        await expect(meta).toBeVisible({ timeout: 30_000 });
        await meta.scrollIntoViewIfNeeded();
        await shot(page, `feed-${width}`);
        const age = page.getByText('2mo ago').first();
        await expect(age).toBeVisible();
        expect(await lines(age)).toBe(1);
        const dot = page.getByText('·', { exact: true }).first();
        const tops = await Promise.all([dot, age].map(async (el) => (await el.boundingBox())!.y));
        expect(Math.abs(tops[0]! - tops[1]!)).toBeLessThan(3); // the dot is not left alone on the line above
      } finally {
        await deleteTestStory(story.id);
      }
    });
  }

  test('letters, no drafts: the sentence reads as one sentence', async ({ page }) => {
    await setTestSession(page, user.email);
    await page.setViewportSize({ width: 375, height: 800 });
    await page.goto('/letters');
    const line = page.getByText(/Nothing here yet\. Use/).first();
    await expect(line).toBeVisible({ timeout: 30_000 });
    await shot(page, 'drafts-375');
    expect(await lines(line)).toBe(1);
  });

  test('share a story: who can see it is said once', async ({ page }) => {
    await setTestSession(page, user.email);
    await page.goto('/create');
    const line = page.getByText(/This will be public/);
    await expect(line).toBeVisible({ timeout: 30_000 });
    await shot(page, 'create-1280');
    expect((await line.innerText()).match(/visible on your profile/gi)).toHaveLength(1);
  });

  test('add a point to a story: who can see it is said once', async ({ page }) => {
    const story = await createTestStory(user.user.id, { title: 'P1971', content: 'P1971 story' });
    try {
      await setTestSession(page, user.email);
      await page.goto(`/story/${story.id}?addPoint=true`);
      const line = page.getByText(/This will be public/);
      await expect(line).toBeVisible({ timeout: 30_000 });
      expect((await line.innerText()).match(/visible on your profile/gi)).toHaveLength(1);
    } finally {
      await deleteTestStory(story.id);
    }
  });

  test('editing an event: Cancel is quiet beside Save Changes', async ({ page }) => {
    const event = await createTestEvent(user.user.id, new Date(Date.now() + 3 * 86_400_000), { title: 'P1971 event' });
    try {
      await setTestSession(page, user.email);
      await page.goto(`/events/${event.slug}/edit`);
      await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toHaveCSS('border-top-width', '0px', { timeout: 30_000 });
    } finally {
      await deleteTestEvent(event.id);
    }
  });

  test('page not found: it has a main heading', async ({ page }) => {
    await page.goto('/no-such-page-p1971');
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible({ timeout: 30_000 });
  });

  test('partner agreement at 320: the name field stays inside the certificate, and its hint can be read', async ({ page }) => {
    await setTestSession(page, user.email);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/agreements/new/create');
    const field = page.locator('input[aria-required="true"][maxlength="110"]').first();
    await expect(field).toBeVisible({ timeout: 30_000 });
    await field.scrollIntoViewIfNeeded();
    await shot(page, 'agreement-320');
    const got = await field.evaluate((node) => ({
      right: node.getBoundingClientRect().right, boxRight: node.closest('p')!.getBoundingClientRect().right,
      ink: getComputedStyle(node, '::placeholder').color,
    }));
    expect(got.right).toBeLessThanOrEqual(got.boxRight + 0.5);
    expect(got.ink).toBe('rgba(26, 26, 26, 0.65)');
  });

  test('partner agreement at desktop width: the name field shows its whole hint', async ({ page }) => {
    await setTestSession(page, user.email);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/agreements/new/create');
    const field = page.locator('input[aria-required="true"][maxlength="110"]').first();
    await expect(field).toBeVisible({ timeout: 30_000 });
    await field.scrollIntoViewIfNeeded();
    await shot(page, 'agreement-1280');
    const { need, has } = await field.evaluate((node) => {
      const input = node as HTMLInputElement;
      const hint = getComputedStyle(input, '::placeholder');
      const probe = document.createElement('span');
      Object.assign(probe.style, { font: hint.font, whiteSpace: 'pre', position: 'absolute' });
      probe.textContent = input.placeholder;
      document.body.append(probe);
      const need = probe.getBoundingClientRect().width;
      probe.remove();
      const box = getComputedStyle(input);
      return { need, has: input.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight) };
    });
    expect(need).toBeGreaterThan(100); // the probe measured real text
    expect(has).toBeGreaterThanOrEqual(need);
  });
});
