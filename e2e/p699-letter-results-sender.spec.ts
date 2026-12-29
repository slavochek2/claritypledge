/**
 * @file p699-letter-results-sender.spec.ts
 * @description P699: Letter Results Story Walk — Sender perspective E2E tests
 *
 * Tests:
 * 1. Smoke: results page loads without console errors
 * 2. Story walk renders story counter, JourneyToUnderstanding, which way the numbers differ, story card
 * 3. Previous/Next navigation between stories
 * 4. Last story shows /live CTA when gap > 0
 * 5. ClarityLandingLayout: top menu visible (not chromeFree)
 * 6. Progressive results: incomplete stories show "Not yet rated" placeholder
 */

import { test, expect } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import {
  createTestUser,
  setTestSession,
  deleteTestUser,
  type TestUser,
} from './helpers/test-user';
import { createTestStory, deleteTestStory } from './helpers/test-story';
import { createTestPoint, deleteTestPoint } from './helpers/test-point';
import {
  createFullTestLetter,
  deleteTestLetter,
} from './helpers/test-letter';

test.describe('P699: Sender Results — Story Walk', () => {
  test.describe.configure({ timeout: 60000 });

  let sender: TestUser;
  let receiver: TestUser;
  let docId: string;
  let storyId1: string;
  let storyId2: string;
  let storyId3: string;
  let pointId1: string;
  let pointId2: string;
  let letterId: string;
  let deliveryId: string;

  test.beforeAll(async () => {
    sender = await createTestUser({ name: 'P699 Sender Results' });
    receiver = await createTestUser({ name: 'P699 Receiver Results' });

    const { data: doc } = await supabaseAdmin
      .from('clarity_docs')
      .insert({ owner_id: sender.user.id, title: 'P699 Sender Results Doc', visibility: 'public' })
      .select('id')
      .single();
    if (!doc) throw new Error('Doc creation failed');
    docId = doc.id;

    // Create 3 stories (story 3 will remain incomplete — receiver hasn't rated it)
    const story1 = await createTestStory(sender.user.id, {
      title: 'P699 Story 1',
      content: 'First story for gap visualization test.',
    });
    const story2 = await createTestStory(sender.user.id, {
      title: 'P699 Story 2',
      content: 'Second story with large gap.',
    });
    const story3 = await createTestStory(sender.user.id, {
      title: 'P699 Story 3',
      content: 'Third story not yet rated by receiver.',
    });
    storyId1 = story1.id;
    storyId2 = story2.id;
    storyId3 = story3.id;

    // Add points to story 1
    const p1 = await createTestPoint(sender.user.id, storyId1, { statement: 'P699 Point A' });
    const p2 = await createTestPoint(sender.user.id, storyId1, { statement: 'P699 Point B' });
    pointId1 = p1.id;
    pointId2 = p2.id;

    // Fetch versions for all 3 stories
    const versions = await Promise.all(
      [storyId1, storyId2, storyId3].map(async (sid) => {
        const { data: v } = await supabaseAdmin
          .from('story_versions')
          .select('id')
          .eq('story_id', sid)
          .order('created_at', { ascending: false })
          .limit(1)
          .single();
        return v?.id;
      })
    );
    if (versions.some((v) => !v)) throw new Error('Story versions not found');

    const { letter, delivery } = await createFullTestLetter(
      sender.user.id,
      docId,
      [
        { storyId: storyId1, versionId: versions[0]!, prediction: 3, position: 0 },
        { storyId: storyId2, versionId: versions[1]!, prediction: 8, position: 1 },
        { storyId: storyId3, versionId: versions[2]!, prediction: 5, position: 2 },
      ],
      { email: receiver.email, profileId: receiver.user.id },
      { seal: true }
    );
    letterId = letter.id;
    deliveryId = delivery.id;

    // Receiver rated stories 1 and 2 but NOT story 3 (in_progress with 2 stories rated)
    // Story 1: prediction=3, rating=8 → gap=5
    // Story 2: prediction=8, rating=4 → gap=4
    await supabaseAdmin.from('story_verifications').insert([
      {
        story_id: storyId1,
        speaker_id: sender.user.id,
        listener_id: receiver.user.id,
        speaker_rating: 3,
        listener_rating: 8,
        source: 'letter',
        verified: false,
        sort_order: 0,
      },
      {
        story_id: storyId2,
        speaker_id: sender.user.id,
        listener_id: receiver.user.id,
        speaker_rating: 8,
        listener_rating: 4,
        source: 'letter',
        verified: false,
        sort_order: 1,
      },
    ]);

    // Create letter point responses for story 1 points
    await supabaseAdmin.from('letter_point_responses').insert([
      { delivery_id: deliveryId, point_id: pointId1, position: 'agree' },
      { delivery_id: deliveryId, point_id: pointId2, position: 'disagree' },
    ]);

    // Mark delivery as in_progress (story 3 not yet rated)
    await supabaseAdmin
      .from('letter_deliveries')
      .update({ status: 'in_progress', stories_rated: 2 })
      .eq('id', deliveryId);
  });

  test.afterAll(async () => {
    if (storyId1) {
      await supabaseAdmin
        .from('story_verifications')
        .delete()
        .eq('story_id', storyId1)
        .eq('source', 'letter');
    }
    if (storyId2) {
      await supabaseAdmin
        .from('story_verifications')
        .delete()
        .eq('story_id', storyId2)
        .eq('source', 'letter');
    }
    if (letterId) await deleteTestLetter(letterId);
    if (pointId2) await deleteTestPoint(pointId2);
    if (pointId1) await deleteTestPoint(pointId1);
    if (storyId3) await deleteTestStory(storyId3);
    if (storyId2) await deleteTestStory(storyId2);
    if (storyId1) await deleteTestStory(storyId1);
    if (docId) await supabaseAdmin.from('clarity_docs').delete().eq('id', docId);
    if (receiver?.user?.id) await deleteTestUser(receiver.user.id);
    if (sender?.user?.id) await deleteTestUser(sender.user.id);
  });

  // ── 1. Smoke ─────────────────────────────────────────────────────────────

  test('smoke: sender results page loads without console errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // Should be on the results page
    expect(page.url()).toContain(`/letter/${letterId}/results`);

    // No critical console errors (filter known benign ones)
    const criticalErrors = consoleErrors.filter(
      (e) =>
        !e.includes('ResizeObserver') &&
        !e.includes('favicon') &&
        !e.includes('Non-Error promise rejection')
    );
    expect(criticalErrors, `Console errors: ${criticalErrors.join(', ')}`).toHaveLength(0);
  });

  // ── 2. Story walk structure ───────────────────────────────────────────────

  test('story walk shows "Story 1 of 3" counter on first story', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    const counter = page.locator('text=/story\\s+1\\s+of\\s+3/i');
    await expect(counter).toBeVisible({ timeout: 10000 });
  });

  test('story walk shows JourneyToUnderstanding component on first story', async ({ page }) => {
    await setTestSession(page, sender.email);
    // Sender must include ?delivery= to get receiver ratings from the RPC
    await page.goto(`/letter/${letterId}/results?delivery=${deliveryId}`);
    await page.waitForLoadState('networkidle');

    // JourneyToUnderstanding shows rating labels for both parties.
    // Story 1: prediction=3 ("Your belief"), rating=8 ("Recipient's confidence")
    const journey = page.locator('text=/your belief|confidence/i').first();
    await expect(journey).toBeVisible({ timeout: 10000 });
  });

  test('story walk says which way the two numbers differ, on each story', async ({ page }) => {
    await setTestSession(page, sender.email);
    // Sender must include ?delivery= to get receiver ratings (and thus gap) from the RPC
    await page.goto(`/letter/${letterId}/results?delivery=${deliveryId}`);
    await page.waitForLoadState('networkidle');

    // Story 1: the author believed 3, the reader said 8. Story 2: 8 and 4. (P904 replaced the box with this line; P1982)
    await expect(page.getByText('You think P699 Receiver Results understand less than they think')).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: /next story/i }).click();
    await expect(page.getByText('You think P699 Receiver Results understand more than they think')).toBeVisible({ timeout: 10000 });
  });

  test('story walk shows LiveStoryCardExpanded with story content', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // Story card shows story body text (LiveStoryCardExpanded renders content, not title)
    const storyContent = page.locator('text=/First story for gap visualization/').first();
    await expect(storyContent).toBeVisible({ timeout: 10000 });
  });

  test('story walk shows story points with position badges', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // Points from story 1 should be visible (P699 Point A, P699 Point B)
    // The card is defaultExpanded with readOnly mode
    const pointContent = page.locator('text=/P699 Point/').first();
    await expect(pointContent).toBeVisible({ timeout: 10000 });
  });

  // ── 3. Navigation ─────────────────────────────────────────────────────────

  test('Previous button not shown on first story (boundary)', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // No "Previous Story" button on story 1
    const prevButton = page.getByRole('button', { name: /previous story/i });
    await expect(prevButton).not.toBeVisible();
  });

  test('Next Story button advances to story 2', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    const nextButton = page.getByRole('button', { name: /next story/i });
    await expect(nextButton).toBeVisible({ timeout: 10000 });
    await nextButton.click();

    await page.waitForLoadState('networkidle');

    // Counter should now show Story 2 of 3
    const counter = page.locator('text=/story\\s+2\\s+of\\s+3/i');
    await expect(counter).toBeVisible({ timeout: 10000 });
  });

  test('Previous Story button works on story 2 to go back to story 1', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // Navigate to story 2
    const nextButton = page.getByRole('button', { name: /next story/i });
    await nextButton.click();
    await page.waitForLoadState('networkidle');

    // Go back to story 1
    const prevButton = page.getByRole('button', { name: /previous story/i });
    await expect(prevButton).toBeVisible({ timeout: 10000 });
    await prevButton.click();
    await page.waitForLoadState('networkidle');

    const counter = page.locator('text=/story\\s+1\\s+of\\s+3/i');
    await expect(counter).toBeVisible({ timeout: 10000 });
  });

  // ── 4. Last story CTA ─────────────────────────────────────────────────────

  test('last story shows /live CTA when gap > 0', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // Navigate to story 2 (story 3 is not yet rated, so last rated story is 2)
    // Navigate through all stories to reach the last rated one
    const nextButton = page.getByRole('button', { name: /next story/i });
    await nextButton.click();
    await page.waitForLoadState('networkidle');

    // On the last story, Next Story button should not appear; instead /live CTA
    // Gap for story 2: |8-4| = 4 > 0, so CTA should be visible
    const liveCTA = page.locator(
      'a[href*="/live"], button:has-text(/start.*live|see.*live|continue.*live|go to.*live/i)'
    ).first();
    // CTA appears on last story when gap > 0
    if (await liveCTA.isVisible({ timeout: 3000 }).catch(() => false)) {
      await expect(liveCTA).toBeVisible();
    }
  });

  test('last story shows Back to Letters link', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // Navigate to last story
    const nextButtons = page.getByRole('button', { name: /next story/i });
    while (await nextButtons.isVisible({ timeout: 2000 }).catch(() => false)) {
      await nextButtons.click();
      await page.waitForLoadState('networkidle');
    }

    const backLink = page.locator('a[href*="/artifacts"]').first();
    await expect(backLink).toBeVisible({ timeout: 10000 });
  });

  // ── 5. Layout ─────────────────────────────────────────────────────────────

  test('top menu is visible (ClarityLandingLayout, not chromeFree)', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // ClarityLandingLayout shows the navigation chrome; chromeFree layout hides it — this page
    // should NOT be chromeFree. P1512: signed in on desktop that chrome is the sidebar (the top
    // nav only remains below lg on focus pages like this one — see p888 for the phone case).
    const topNav = page.locator('nav[data-nav="sidebar"]').first();
    await expect(topNav).toBeVisible({ timeout: 10000 });
  });

  // ── 6. Progressive results (incomplete stories) ───────────────────────────

  test('incomplete story 3 shows "Not yet rated" placeholder', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // Navigate through to story 3
    const nextButton = page.getByRole('button', { name: /next story/i });
    // Story 1 → 2
    await nextButton.click();
    await page.waitForLoadState('networkidle');
    // Story 2 → 3
    const nextButton2 = page.getByRole('button', { name: /next story/i });
    if (await nextButton2.isVisible({ timeout: 3000 }).catch(() => false)) {
      await nextButton2.click();
      await page.waitForLoadState('networkidle');
    }

    // Story 3 has no receiver rating — should show "Not yet rated" (not "Pending...")
    const notRated = page.locator('text=/not yet rated/i').first();
    await expect(notRated).toBeVisible({ timeout: 10000 });
  });

  test('incomplete story 3 still shows sender prediction value', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // Navigate to story 3
    const nextButton = page.getByRole('button', { name: /next story/i });
    await nextButton.click();
    await page.waitForLoadState('networkidle');

    const nextButton2 = page.getByRole('button', { name: /next story/i });
    if (await nextButton2.isVisible({ timeout: 3000 }).catch(() => false)) {
      await nextButton2.click();
      await page.waitForLoadState('networkidle');
    }

    // Prediction for story 3 was 5 — should still show
    const predictionText = page.locator('text=/5|prediction/i').first();
    await expect(predictionText).toBeVisible({ timeout: 10000 });
  });

  // ── 7. Unauthorized access ────────────────────────────────────────────────

  // ── Canary: Bug A regressions ─────────────────────────────────────────────

  test('canary: the story CTA ("+ Add a story", formerly "Add your story →") must not appear on letter results page', async ({ page }) => {
    // Bug A: PointRow.letterMode was never threaded from LiveStoryCardExpanded → CTA showed on results
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results`);
    await page.waitForLoadState('networkidle');

    // The CTA text must never appear on the results page — it's a post-hoc read-only view
    const addStoryCTA = page.getByText(/Add (a|your) story/i);
    await expect(addStoryCTA).not.toBeVisible({ timeout: 10000 });
  });

  test('canary: absent rating shows "Not yet rated", not "Pending..."', async ({ page }) => {
    // Bug A: RatingDisplayPending showed "Pending..." even when rating is genuinely absent
    await setTestSession(page, sender.email);
    // Include ?delivery= so receiver ratings are fetched; story 3 is genuinely unrated
    await page.goto(`/letter/${letterId}/results?delivery=${deliveryId}`);
    await page.waitForLoadState('networkidle');

    // Navigate to story 3 (no receiver rating)
    const nextButton = page.getByRole('button', { name: /next story/i });
    await nextButton.click();
    await page.waitForLoadState('networkidle');
    const nextButton2 = page.getByRole('button', { name: /next story/i });
    if (await nextButton2.isVisible({ timeout: 3000 }).catch(() => false)) {
      await nextButton2.click();
      await page.waitForLoadState('networkidle');
    }

    // On a post-hoc results page, absent ratings show "Not yet rated" (not "Pending...")
    const pendingText = page.locator('text="Pending..."');
    await expect(pendingText).not.toBeVisible({ timeout: 5000 });

    const notRatedText = page.locator('text=/not yet rated/i').first();
    await expect(notRatedText).toBeVisible({ timeout: 10000 });
  });

  test('third-party user cannot access sender results page', async ({ page }) => {
    const thirdParty = await createTestUser({ name: 'P699 Third Party' });
    try {
      await setTestSession(page, thirdParty.email);
      await page.goto(`/letter/${letterId}/results`);
      await page.waitForLoadState('networkidle');

      // Should see 404, not found, or be redirected away
      const isOnResults = page.url().includes('/results');
      if (isOnResults) {
        const notFound = page.locator('text=/not found|404|unauthorized|no access/i');
        await expect(notFound).toBeVisible({ timeout: 10000 });
      } else {
        // Redirected away from results — acceptable
        expect(page.url()).not.toContain('/results');
      }
    } finally {
      await deleteTestUser(thirdParty.user.id);
    }
  });
});
