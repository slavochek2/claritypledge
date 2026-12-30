/**
 * @file p725-letter-identity.spec.ts
 * @description P725: Other participant identity across letter surfaces
 *
 * Covers (lists rewritten for the Artifacts page, P1545; repaired in P1981):
 * 1. Smoke: /letters leads to the Letters tab without console errors
 * 2-3. Received: the row names the sender; pressing it anywhere opens the letter
 * 4-6. Sent: the row says who the letter went to, or "Public link"
 * 7. Letter-reading page: the sender's name, linked to their profile on the cover
 * 8. Results page: identity row renders above story walk
 * 9. Results role label: "Letter from [Name]" (recipient) / "Letter to [Name]" (author)
 * 10. Navigation: Drafts, Sent, Received in that order; "New letter" on each
 * Boundary:
 * 11. Null-slug user: name renders as plain text, no link
 * 12. Long name truncation: overflow ellipsis applied
 */

import { test, expect, type Page } from '@playwright/test';
import { supabaseAdmin } from './helpers/supabase-admin';
import {
  createTestUser,
  setTestSession,
  deleteTestUser,
  type TestUser,
} from './helpers/test-user';
import { createTestStory, deleteTestStory } from './helpers/test-story';
import {
  createFullTestLetter,
  createTestLetter,
  completeTestDelivery,
  deleteTestLetter,
  sealTestLetter,
} from './helpers/test-letter';

test.describe('P725: Letter identity surfaces', () => {
  test.describe.configure({ timeout: 60_000 });

  let sender: TestUser;
  let receiver: TestUser;
  let docId: string;
  let storyId: string;
  let letterId: string;
  let deliveryId: string;
  let _invitationToken: string;
  // A letter the receiver has not answered yet
  let unreadLetterId: string;
  let unreadDocId: string;
  let unreadDeliveryId: string;
  // Null-slug letter
  let nullSlugSender: TestUser;
  let nullSlugLetterId: string;
  let nullSlugDocId: string;
  let nullSlugStoryId: string;
  // Public link letter
  let publicLinkLetterId: string;
  let publicLinkDocId: string;

  test.beforeAll(async () => {
    // Primary sender/receiver with slugs
    sender = await createTestUser({ name: 'P725 Sender User' });
    receiver = await createTestUser({ name: 'P725 Receiver With A Name Too Long For One Row On Any Screen' });

    // Create doc + story for primary letter
    const { data: doc } = await supabaseAdmin
      .from('clarity_docs')
      .insert({ owner_id: sender.user.id, title: 'P725 Identity Doc' })
      .select('id')
      .single();
    if (!doc) throw new Error('Doc creation failed');
    docId = doc.id;

    const story = await createTestStory(sender.user.id, { title: 'P725 Identity Story', content: 'Identity test story content.' });
    storyId = story.id;

    const { data: version } = await supabaseAdmin
      .from('story_versions')
      .select('id')
      .eq('story_id', storyId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();
    if (!version) throw new Error('Story version not found');

    // Primary sealed letter to receiver
    const { letter, delivery } = await createFullTestLetter(
      sender.user.id,
      docId,
      [{ storyId, versionId: version.id, prediction: 6, position: 0 }],
      { email: receiver.email, profileId: receiver.user.id },
      { seal: true }
    );
    letterId = letter.id;
    deliveryId = delivery.id;

    const { data: deliveryRow } = await supabaseAdmin
      .from('letter_deliveries')
      .select('invitation_token')
      .eq('id', deliveryId)
      .single();
    _invitationToken = deliveryRow?.invitation_token ?? '';

    // Add rating + complete for results page
    await supabaseAdmin.from('story_verifications').insert({
      story_id: storyId,
      speaker_id: sender.user.id,
      listener_id: receiver.user.id,
      speaker_rating: 6,
      listener_rating: 8,
      source: 'letter',
      verified: false,
      sort_order: 0,
    });
    await completeTestDelivery(deliveryId, 1);

    const { data: unreadDoc } = await supabaseAdmin
      .from('clarity_docs')
      .insert({ owner_id: sender.user.id, title: 'P725 Unread Doc' })
      .select('id')
      .single();
    if (!unreadDoc) throw new Error('Unread doc creation failed');
    unreadDocId = unreadDoc.id;
    const unread = await createFullTestLetter(
      sender.user.id,
      unreadDocId,
      [{ storyId, versionId: version.id, prediction: 6, position: 0 }],
      { email: receiver.email, profileId: receiver.user.id },
      { seal: true }
    );
    unreadLetterId = unread.letter.id;
    unreadDeliveryId = unread.delivery.id;

    // Null-slug sender — create user then set slug=null
    nullSlugSender = await createTestUser({ name: 'P725 NullSlug Sender' });
    await supabaseAdmin
      .from('profiles')
      .update({ slug: null })
      .eq('id', nullSlugSender.user.id);

    const { data: nsDoc } = await supabaseAdmin
      .from('clarity_docs')
      .insert({ owner_id: nullSlugSender.user.id, title: 'P725 NullSlug Doc' })
      .select('id')
      .single();
    if (!nsDoc) throw new Error('NullSlug doc creation failed');
    nullSlugDocId = nsDoc.id;

    const nsStory = await createTestStory(nullSlugSender.user.id, { title: 'P725 NullSlug Story' });
    nullSlugStoryId = nsStory.id;

    const { data: nsVersion } = await supabaseAdmin
      .from('story_versions')
      .select('id')
      .eq('story_id', nullSlugStoryId)
      .order('created_at', { ascending: false })
      .limit(1)
      .single();

    const { letter: nsLetter } = await createFullTestLetter(
      nullSlugSender.user.id,
      nullSlugDocId,
      [{ storyId: nullSlugStoryId, versionId: nsVersion?.id ?? '', prediction: 5, position: 0 }],
      { email: receiver.email, profileId: receiver.user.id },
      { seal: true }
    );
    nullSlugLetterId = nsLetter.id;

    // Public link letter (one-to-many, no specific recipient)
    const { data: plDoc } = await supabaseAdmin
      .from('clarity_docs')
      .insert({ owner_id: sender.user.id, title: 'P725 Public Link Doc' })
      .select('id')
      .single();
    if (!plDoc) throw new Error('Public link doc creation failed');
    publicLinkDocId = plDoc.id;

    const plLetter = await createTestLetter(sender.user.id, publicLinkDocId, {
      mode: 'one-to-many',
    });
    publicLinkLetterId = plLetter.id;
    // getAllSentLetters filters status='sealed' — unsealed letters don't appear on sent tab.
    await sealTestLetter(publicLinkLetterId);
  });

  test.afterAll(async () => {
    if (storyId) {
      await supabaseAdmin
        .from('story_verifications')
        .delete()
        .eq('story_id', storyId)
        .eq('source', 'letter');
    }
    if (publicLinkLetterId) await deleteTestLetter(publicLinkLetterId);
    if (publicLinkDocId) await supabaseAdmin.from('clarity_docs').delete().eq('id', publicLinkDocId);
    if (nullSlugLetterId) await deleteTestLetter(nullSlugLetterId);
    if (nullSlugStoryId) await deleteTestStory(nullSlugStoryId);
    if (nullSlugDocId) await supabaseAdmin.from('clarity_docs').delete().eq('id', nullSlugDocId);
    if (nullSlugSender?.user?.id) await deleteTestUser(nullSlugSender.user.id);
    if (unreadLetterId) await deleteTestLetter(unreadLetterId);
    if (unreadDocId) await supabaseAdmin.from('clarity_docs').delete().eq('id', unreadDocId);
    if (letterId) await deleteTestLetter(letterId);
    if (storyId) await deleteTestStory(storyId);
    if (docId) await supabaseAdmin.from('clarity_docs').delete().eq('id', docId);
    if (receiver?.user?.id) await deleteTestUser(receiver.user.id);
    if (sender?.user?.id) await deleteTestUser(sender.user.id);
  });

  /** One list of the Letters tab (P1545: Drafts, Sent and Received are three lists of one tab). */
  const openList = async (page: Page, who: TestUser, list: 'drafts' | 'sent' | 'received') => {
    await setTestSession(page, who.email);
    await page.goto(`/artifacts?tab=letters&list=${list}`);
    const chosen = page.getByRole('group', { name: 'Letters lists' }).getByRole('button', { name: new RegExp(`^${list}`, 'i') });
    await expect(chosen).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
  };
  const row = (page: Page, title: string) => page.getByTestId('artifact-row').filter({ hasText: title });

  // ── 1. Smoke ───────────────────────────────────────────────────────────────

  test('smoke: /letters leads to the Letters tab without console errors', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await setTestSession(page, sender.email);
    await page.goto('/letters');

    await expect(page).toHaveURL(/\/artifacts\?tab=letters/);
    await expect(page.getByRole('tab', { name: /^Letters/ })).toHaveAttribute('aria-selected', 'true');
    await page.waitForLoadState('networkidle'); // the lists have loaded, or said why not

    const realErrors = consoleErrors.filter(
      (e) => !e.includes('ResizeObserver') && !e.includes('favicon')
    );
    expect(realErrors, `Console errors: ${realErrors.join('\n')}`).toHaveLength(0);
  });

  // ── 2-3. Received: the row names the sender and opens the letter ──────────
  // P1545: the whole row is one link to the letter; the names on it are text, no longer links to a profile.

  test('received: the row names the sender', async ({ page }) => {
    await openList(page, receiver, 'received');
    await expect(row(page, 'P725 Unread Doc').getByTestId('artifact-meta')).toContainText(`From ${sender.name}`, { timeout: 20_000 });
  });

  test('received: pressing the row, also on the name, opens the letter and not a profile', async ({ page }) => {
    await openList(page, receiver, 'received');
    const unread = row(page, 'P725 Unread Doc');
    await expect(unread).toBeVisible({ timeout: 20_000 });
    await expect(unread.getByRole('link')).toHaveCount(1);
    const name = (await unread.getByTestId('artifact-meta').boundingBox())!;
    await page.mouse.click(name.x + 60, name.y + name.height / 2);
    await expect(page).toHaveURL(new RegExp(`/letter/${unreadDeliveryId}`), { timeout: 10_000 });
  });

  // ── 4-6. Sent: who a letter went to ───────────────────────────────────────

  test('sent: the row says who the letter went to; a letter with no person says "Public link"', async ({ page }) => {
    await openList(page, sender, 'sent');
    // The letter was written to an email address, with no name given.
    await expect(row(page, 'P725 Unread Doc').getByTestId('artifact-meta')).toContainText(`To ${receiver.email}`, { timeout: 20_000 });
    await expect(row(page, 'P725 Public Link Doc').getByTestId('artifact-meta')).toContainText('Public link');
  });

  // ── 7. Letter-reading page: identity row shows sender ────────────────────

  test('letter-reading page: sender identity row visible', async ({ page }) => {
    await setTestSession(page, receiver.email);
    await page.goto(`/letter/${deliveryId}`);
    await page.waitForLoadState('networkidle');

    const senderName = page.getByText(sender.name).first();
    await expect(senderName, 'Sender name not visible on reading page').toBeVisible({
      timeout: 10_000,
    });
  });

  test('letter-reading page: sender name is linked to /p/:slug', async ({ page }) => {
    await setTestSession(page, receiver.email);
    // The cover of a letter not answered yet; an answered one shows its thank-you, where the name is text.
    await page.goto(`/letter/${unreadDeliveryId}`);
    await page.waitForLoadState('networkidle');

    const senderLink = page.locator(`a[href*="/p/${sender.slug}"]`).first();
    await expect(senderLink, `Sender profile link /p/${sender.slug} not found on reading page`).toBeVisible({
      timeout: 10_000,
    });
  });

  // ── 8. Results page: identity row renders above story walk ────────────────

  test('results page: identity row visible (sender perspective)', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results?delivery=${deliveryId}`);
    await page.waitForLoadState('networkidle');

    const receiverName = page.getByText(receiver.name).first();
    await expect(receiverName, 'Receiver name not found on results page (sender perspective)').toBeVisible({
      timeout: 10_000,
    });
  });

  test('results page: identity row visible (receiver perspective)', async ({ page }) => {
    await setTestSession(page, receiver.email);
    await page.goto(`/letter/${letterId}/results?delivery=${deliveryId}`);
    await page.waitForLoadState('networkidle');

    const senderName = page.getByText(sender.name).first();
    await expect(senderName, 'Sender name not found on results page (receiver perspective)').toBeVisible({
      timeout: 10_000,
    });
  });

  test('results page: identity row has profile link (sender perspective)', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results?delivery=${deliveryId}`);
    await page.waitForLoadState('networkidle');

    const receiverLink = page.locator(`a[href*="/p/${receiver.slug}"]`).first();
    await expect(receiverLink, `Receiver profile link not found on results page`).toBeVisible({
      timeout: 10_000,
    });
  });

  // ── 9. Results role label ─────────────────────────────────────────────────

  test('results role label: recipient sees "Letter from [Name]"', async ({ page }) => {
    await setTestSession(page, receiver.email);
    await page.goto(`/letter/${letterId}/results?delivery=${deliveryId}`);
    await page.waitForLoadState('networkidle');

    const roleLabel = page.getByText(/letter from/i).first();
    await expect(roleLabel, 'Role label "Letter from" not found for recipient').toBeVisible({
      timeout: 10_000,
    });
  });

  test('results role label: author sees "Letter to [Name]"', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results?delivery=${deliveryId}`);
    await page.waitForLoadState('networkidle');

    const roleLabel = page.getByText(/letter to/i).first();
    await expect(roleLabel, 'Role label "Letter to" not found for author').toBeVisible({
      timeout: 10_000,
    });
  });

  // ── 10. Navigation ─────────────────────────────────────────────────────────

  test('navigation: the Letters tab opens on Drafts, and its lists are Drafts, Sent, Received', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto('/artifacts?tab=letters');
    const lists = page.getByRole('group', { name: 'Letters lists' }).getByRole('button');
    await expect(lists).toHaveText(['Drafts', 'Sent', 'Received'], { timeout: 20_000 });
    await expect(lists.first()).toHaveAttribute('aria-pressed', 'true');
  });

  for (const list of ['drafts', 'sent', 'received'] as const) {
    test(`navigation: "New letter" is there on ${list}`, async ({ page }) => {
      await openList(page, sender, list);
      await expect(page.getByRole('button', { name: 'New letter' })).toBeVisible();
    });
  }

  // ── 11. Boundary: null-slug sender renders plain text, no link ────────────

  // Skipped after P736 enforced profiles.slug NOT NULL — the setup UPDATE silently fails
  // against the new constraint, so nullSlugSender keeps its generated slug and the assertion
  // always fails. The UI fallback (plain text when slug is null) is still correct defensively,
  // but the scenario is no longer reachable end-to-end. Defensive branch covered by unit tests.
  test.skip('null-slug sender: name renders as plain text without link in inbox', async ({ page }) => {
    await setTestSession(page, receiver.email);
    await page.goto('/artifacts');
    await page.waitForLoadState('networkidle');

    const inboxTab = page.getByRole('tab', { name: /inbox/i });
    if (await inboxTab.isVisible({ timeout: 5_000 }).catch(() => false)) {
      await inboxTab.click();
      await page.waitForLoadState('networkidle');
    }

    // nullSlugSender has slug=null — no /p/ link should exist for their name
    const profileLink = page.locator(`a[href*="/p/${nullSlugSender.slug}"]`).first();
    const linkVisible = await profileLink.isVisible({ timeout: 3_000 }).catch(() => false);
    expect(linkVisible, 'Should not show a /p/ link for null-slug sender').toBe(false);

    const nameText = page.getByText(nullSlugSender.name).first();
    if (await nameText.isVisible({ timeout: 5_000 }).catch(() => false)) {
      const isLink = await nameText.evaluate((el) => {
        let node: Element | null = el;
        while (node) {
          if (node.tagName === 'A') return true;
          node = node.parentElement;
        }
        return false;
      });
      expect(isLink, 'Null-slug name should not be wrapped in a link').toBe(false);
    }
  });

  // ── 12. Boundary: long name truncation ────────────────────────────────────

  test('long name truncation: identity row name applies overflow ellipsis', async ({ page }) => {
    await setTestSession(page, sender.email);
    await page.goto(`/letter/${letterId}/results?delivery=${deliveryId}`);
    await page.waitForLoadState('networkidle');

    const name = page.getByRole('main').getByText(receiver.name, { exact: true }).first();
    await expect(name).toBeVisible({ timeout: 15_000 });
    expect(await name.evaluate((el) => el.scrollWidth > el.clientWidth), 'the name is longer than its place').toBe(true);
    await expect(name).toHaveCSS('text-overflow', 'ellipsis');
    // The dots are drawn on a block only: on a flex box the browser cuts the name in the middle of a letter.
    await expect(name).toHaveCSS('display', 'block');
  });
});
