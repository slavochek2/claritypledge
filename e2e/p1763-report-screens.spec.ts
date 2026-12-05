// e2e-exclusive: parks and restores the TEST server's single admin account, so no other spec may run beside it.
/**
 * @file p1763-report-screens.spec.ts
 * @description P1763 screens at 320, 375 and desktop: the Report form opened from a story's ⋯ on a profile,
 * its sent state, and the admin page with an open report and an item in force. Screenshots go to
 * test-results/p1763 for the visual check. TEST allows one admin, so it is parked and always restored.
 */
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession, type TestUser } from './helpers/test-user';
import { createTestStory } from './helpers/test-story';
import { supabaseAdmin } from './helpers/supabase-admin';

const SHOTS = 'test-results/p1763';
const SIZES = [[320, 700], [375, 812], [1280, 900]] as const;

async function shoot(page: Page, name: string) {
  for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    expect(await page.evaluate(() => window.innerWidth)).toBe(w);
    const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(over, `${name}: sideways overflow at ${w}px`).toBe(false);
    // A dialog fades in; a shot taken during the fade shows the page through it.
    await page.screenshot({ path: `${SHOTS}/${name}-${w}.png`, fullPage: true, animations: 'disabled' });
  }
}

test.describe('P1763 screens', () => {
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(180_000);
  let admin: TestUser;
  let author: TestUser;
  let reporter: TestUser;
  let parked: string | null = null;

  test.beforeAll(async () => {
    admin = await createTestUser({ withProfile: true });
    author = await createTestUser({ withProfile: true, name: 'P1763 Author' });
    reporter = await createTestUser({ withProfile: true });
    await createTestStory(author.user.id, { visibility: 'public', content: 'P1763 a story someone may report' });
  });
  test.afterAll(async () => {
    if (admin) await supabaseAdmin.from('profiles').update({ is_admin: false }).eq('id', admin.user.id);
    if (parked) {
      const back = await supabaseAdmin.from('profiles').update({ is_admin: true }).eq('id', parked).select('id');
      if (back.error || back.data?.length !== 1) throw new Error(`P1763 did NOT restore the TEST admin: ${back.error?.message}`);
    }
    if (reporter) await supabaseAdmin.from('reports').delete().eq('reporter_id', reporter.user.id);
    for (const u of [reporter, author, admin]) if (u) await deleteTestUser(u.user.id);
  });

  test('the Report form and its sent state', async ({ page }) => {
    await setTestSession(page, reporter.email);
    await page.goto(`/p/${author.slug}`);
    await page.getByRole('button', { name: 'More actions for this story' }).first().click();
    await page.getByRole('menuitem', { name: 'Report' }).click();
    const dialog = page.getByTestId('report-dialog');
    await expect(dialog).toBeVisible();
    await shoot(page, 'form');
    await dialog.getByRole('radio').first().check();
    await dialog.getByRole('textbox').fill('P1763 a note that is a little longer, to see how it wraps at the narrowest width.');
    await dialog.getByRole('button', { name: 'Send report' }).click();
    await expect(dialog.getByTestId('report-reference')).toBeVisible();
    await shoot(page, 'sent');
  });

  test('the admin page with an open report and an item in force', async ({ page }) => {
    const now = await supabaseAdmin.from('profiles').select('id').eq('is_admin', true).maybeSingle();
    expect(now.error).toBeNull();
    parked = (now.data?.id as string | undefined) ?? null;
    if (parked) expect((await supabaseAdmin.from('profiles').update({ is_admin: false }).eq('id', parked)).error).toBeNull();
    expect((await supabaseAdmin.from('profiles').update({ is_admin: true }).eq('id', admin.user.id)).error).toBeNull();

    await setTestSession(page, admin.email);
    await page.goto('/admin/reports');
    await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible({ timeout: 30_000 });
    await shoot(page, 'admin-open');
    await page.setViewportSize({ width: 1280, height: 900 });
    // TEST is shared: act on this run's own report row only.
    const row = page.getByTestId('admin-report-row').filter({ hasText: 'P1763 a story someone may report' });
    await row.getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('Removed or restricted now')).toBeVisible();
    await shoot(page, 'admin-in-force');
    // While its report says Removed, the list's own Undo is refused and points to the report.
    await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
    await expect(page.getByRole('alert')).toBeVisible();
    await shoot(page, 'admin-undo-refused');
    await row.getByRole('button', { name: 'Undo (reopen)' }).click();
    await expect(page.getByText('Removed or restricted now')).toHaveCount(0);
  });
});
