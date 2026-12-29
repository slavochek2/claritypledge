/**
 * P1932: signed in, Back on the compare and badge pages returns to the profile the person came from, and is drawn once.
 * The unit test (src/tests/p1932-reproduce.test.tsx) covers every state; this covers the real shell, which moves Back
 * into its top bar, at phone and desktop width. P1932_SHOTS=<folder> also saves a screenshot of each state.
 */
import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestPoint, createTestPosition, deleteTestPoint } from './helpers/test-point';

const SIZES = [{ name: 'phone', width: 375, height: 720 }, { name: 'narrow', width: 320, height: 640 }, { name: 'desktop', width: 1280, height: 800 }];

test.describe('P1932: Back on compare and badge, signed in', () => {
  test.describe.configure({ mode: 'serial', timeout: 90_000 });
  let viewer: TestUser;
  let earner: TestUser;
  let plain: TestUser;
  let sessionId: string | undefined;
  let pointId: string | undefined;

  test.beforeAll(async () => {
    [viewer, earner, plain] = await Promise.all([
      createTestUser({ name: 'Vera Viewer' }), createTestUser({ name: 'Ben Earner' }), createTestUser({ name: 'Paula Plain' }),
    ]);
    const session = await supabaseAdmin.from('clarity_sessions').insert({
      code: `B${Date.now().toString(36).slice(-5).toUpperCase()}`, creator_name: viewer.name, creator_profile_id: viewer.user.id,
      joiner_name: earner.name, joiner_profile_id: earner.user.id, live_state: { checksCount: 0 }, last_activity_at: new Date().toISOString(),
    }).select('id').single();
    expect(session.error).toBeNull();
    sessionId = session.data!.id;
    pointId = (await createTestPoint(viewer.user.id, { statement: 'P1932 badge point' })).id;
    await createTestPosition(pointId, earner.user.id, 'agree'); // the profile's own link to compare shows only beside positions
    const badge = await supabaseAdmin.from('badge_points').insert({
      user_id: earner.user.id, point_id: pointId, verified_by: viewer.user.id, session_id: sessionId, position: 'agree',
      verified_at: new Date().toISOString(),
    });
    expect(badge.error).toBeNull();
  });

  test.afterAll(async () => {
    if (pointId) await supabaseAdmin.from('badge_points').delete().eq('point_id', pointId);
    if (sessionId) await supabaseAdmin.from('clarity_sessions').delete().eq('id', sessionId);
    if (pointId) await deleteTestPoint(pointId);
    await Promise.all([viewer, earner, plain].filter(Boolean).map((u) => deleteTestUser(u.user.id)));
  });

  const shot = async (page: Page, name: string) => {
    if (process.env.P1932_SHOTS) await page.screenshot({ path: `${process.env.P1932_SHOTS}/${name}.png` });
  };

  /** On the page it just opened: exactly one Back, on screen, which returns to `from`. */
  async function oneBackTo(page: Page, from: string, ready: RegExp, name: string) {
    await expect(page.getByText(ready).first()).toBeVisible({ timeout: 30_000 });
    const back = page.getByRole('button', { name: /go back/i });
    await expect(back).toHaveCount(1);
    await expect(back).toBeInViewport();
    await shot(page, name);
    await back.click();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 30_000 }).toBe(from);
  }

  for (const size of SIZES) {
    test(`${size.name}: compare, badge and "no badge yet" each have one Back, to the profile`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await setTestSession(page, viewer.email);
      const profile = `/p/${earner.slug}`;
      await page.goto(`${profile}?tab=points`);
      await page.getByRole('link', { name: 'Compare with me' }).click({ timeout: 30_000 });
      await oneBackTo(page, profile, /Where you each stand/i, `${size.name}-compare`);
      await page.getByRole('link', { name: /See their Clarity Badge/ }).click({ timeout: 30_000 });
      await oneBackTo(page, profile, /Verified understanding of the clarity protocol/, `${size.name}-badge`);
      // No link leads here (a profile offers the badge only when there is one), so it is opened by address from the profile.
      await page.goto(`/p/${plain.slug}/badge`);
      await oneBackTo(page, profile, /Badge Not Found/, `${size.name}-no-badge`);
    });
  }
});
