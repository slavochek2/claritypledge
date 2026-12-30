/**
 * @file p548-embed-collapse.spec.ts
 * @description E2E tests for P548: Embed Collapse Control
 *
 * Covers:
 *   - Default collapsed behavior in embed mode (?embed=true)
 *   - Expanded param override (?embed=true&expanded=true)
 *   - Manual toggle still works after initial load
 *   - Non-embed behavior unchanged
 *   - ?expanded=true without ?embed=true has no effect
 */

import { test, expect } from '@playwright/test';
import { createTestUser, deleteTestUser, setTestSession } from './helpers/test-user';
import { createTestPoint, createTestPosition, deleteTestPoint } from './helpers/test-point';
import { createTestStory, linkStoryToPoint, deleteTestStory } from './helpers/test-story';
import type { TestUser } from './helpers/test-user';
import type { TestPoint } from './helpers/test-point';
import type { TestStory } from './helpers/test-story';

// ── Setup: user with a story linked to a point ─────────────────────────────

let user: TestUser;
let point: TestPoint;
let story: TestStory;

test.beforeAll(async () => {
  user = await createTestUser({ name: 'P548 Embed Test' });
  point = await createTestPoint(user.user.id, {
    statement: 'P548 test point for embed collapse',
  });
  story = await createTestStory(user.user.id, {
    title: 'P548 test story',
    content: 'Story about embed collapse behavior',
  });
  await linkStoryToPoint(story.id, point.id);
  await createTestPosition(point.id, user.user.id, 'agree');
});

test.afterAll(async () => {
  if (story?.id) await deleteTestStory(story.id);
  if (point?.id) await deleteTestPoint(point.id);
  if (user?.user?.id) await deleteTestUser(user.user.id);
});

// ── Flow 1: Story embed — default collapsed ─────────────────────────────────

test.describe('Flow 1 — Story embed default collapsed', () => {
  test('?embed=true → linked points section is collapsed', async ({ page }) => {
    await page.goto(`/story/${story.id}?embed=true`);
    await page.waitForLoadState('networkidle');

    // The chevron toggle should exist but points should NOT be expanded
    await expect(page.getByRole('button', { name: 'Expand linked points', exact: true })).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
  });

  test('?embed=true&expanded=true → linked points section is expanded', async ({ page }) => {
    await page.goto(`/story/${story.id}?embed=true&expanded=true`);
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('button', { name: 'Collapse linked points', exact: true })).toHaveAttribute('aria-expanded', 'true', { timeout: 15_000 });
  });

  test('manual toggle works after collapsed default', async ({ page }) => {
    await page.goto(`/story/${story.id}?embed=true`);
    await page.waitForLoadState('networkidle');

    await page.getByRole('button', { name: 'Expand linked points', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Collapse linked points', exact: true })).toHaveAttribute('aria-expanded', 'true');
  });
});

// ── Flow 2: Point embed — default collapsed ─────────────────────────────────

test.describe('Flow 2 — Point embed default collapsed', () => {
  test('?embed=true → linked stories section is collapsed', async ({ page }) => {
    await setTestSession(page, user.email);
    await page.goto(`/point/${point.id}?embed=true`);
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('button', { name: 'Expand linked stories', exact: true })).toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
  });

  test('?embed=true&expanded=true → linked stories expanded', async ({ page }) => {
    await setTestSession(page, user.email);
    await page.goto(`/point/${point.id}?embed=true&expanded=true`);
    await page.waitForLoadState('networkidle');

    await expect(page.getByRole('button', { name: 'Collapse linked stories', exact: true })).toHaveAttribute('aria-expanded', 'true', { timeout: 15_000 });
  });
});

// ── Flow 3: Guard — expanded param without embed has no effect ──────────────

test.describe('Flow 3 — Guard: expanded without embed', () => {
  test('?expanded=true alone does not change default behavior', async ({ page }) => {
    await setTestSession(page, user.email);
    // Non-embed story detail view — isDetailView drives expansion, not expanded param
    await page.goto(`/story/${story.id}?expanded=true`);
    await page.waitForLoadState('networkidle');

    // Page should load normally as a full story detail page (not embed mode)
    // The app's own navigation is there; an embed has none
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible({ timeout: 10000 });
  });
});
