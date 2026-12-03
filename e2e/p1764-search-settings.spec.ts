/**
 * @file p1764-search-settings.spec.ts
 * P1764: the canonical, robots and sitemap settings in a real browser, starting from the built
 * index.html (which ships no canonical). Signed out. The "real pages" block at the end seeds a few
 * rows (host, events, a group) and cleans them up.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { createTestUser, deleteTestUser, type TestUser } from './helpers/test-user';
import { createTestEvent, deleteTestEvent, type TestEvent } from './helpers/test-event';
import { createTestOrganization, deleteTestOrganization, type TestOrganization } from './helpers/test-organization';

const BASE = 'https://claritypledge.com';
const SITEMAP_PATHS = [...readFileSync(path.join(process.cwd(), 'public/sitemap.xml'), 'utf8').matchAll(/<loc>https:\/\/claritypledge\.com(\/[^<]*)<\/loc>/g)].map((m) => m[1]);

const canonicalHrefs = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('link[rel="canonical"]')].map((el) => el.getAttribute('href')));
const robotsContents = (page: Page) =>
  page.evaluate(() => [...document.querySelectorAll('meta[name="robots"]')].map((el) => el.getAttribute('content')));

const tagList = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('meta[name=title],meta[name=description],meta[name=robots],meta[property^="og:"],meta[name^="twitter:"]')]
      .map((el) => `${el.getAttribute('name') ?? el.getAttribute('property')}=${el.getAttribute('content')}`)
      .sort(),
  );

test.describe('P1764 search engine settings', () => {
  test('smoke: a sitemap page loads and has no console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('/builders');
    await expect(page.locator('[data-nav="main"]')).toBeVisible();
    await expect(page.getByText('Something went wrong')).not.toBeVisible();
    expect(errors).toEqual([]);
  });

  test('the sitemap lists the 14 approved pages', () => {
    expect(SITEMAP_PATHS).toHaveLength(14);
  });

  for (const from of ['/program', '/offers']) {
    test(`${from} lands on /pricing`, async ({ page }) => {
      await page.goto(from);
      await page.waitForURL('**/pricing');
      expect(new URL(page.url()).pathname).toBe('/pricing');
    });
  }

  for (const p of SITEMAP_PATHS) {
    test(`sitemap page ${p} stays put, is indexable and names itself once`, async ({ page }) => {
      await page.goto(p);
      await page.waitForLoadState('networkidle');
      expect(new URL(page.url()).pathname).toBe(p);
      await expect.poll(() => canonicalHrefs(page)).toEqual([`${BASE}${p}`]);
      const robots = await robotsContents(page);
      expect(robots).toHaveLength(1);
      expect(robots[0]).not.toContain('noindex');
    });
  }

  for (const p of ['/feed', '/events/list']) {
    test(`${p} has exactly one canonical: the homepage`, async ({ page }) => {
      await page.goto(p);
      await page.waitForLoadState('networkidle');
      await expect.poll(() => canonicalHrefs(page)).toEqual([BASE]);
      expect((await robotsContents(page))[0]).not.toContain('noindex');
    });
  }

  // Every tag but the canonical must stay what the live site showed before this release.
  const SITE_TITLE = 'Clarity Pledge - Commit to Clear Communication';
  const SITE_DESCRIPTION = 'Join professionals worldwide in a public commitment to clear, honest communication. Sign the pledge, get your shareable certificate, and collect endorsements from colleagues.';
  const FEED_TITLE = 'Home — ClarityPledge | Clarity Pledge';
  const FEED_DESCRIPTION = 'Browse public stories and points shared by the ClarityPledge community.';
  const ICON = `${BASE}/clarity-pledge-icon.png`;
  const PLAIN_TAGS = [`description=${SITE_DESCRIPTION}`, 'robots=index, follow', `title=${SITE_TITLE}`];
  const TAGS: Record<string, { title: string; tags: string[] }> = {
    '/events/list': { title: SITE_TITLE, tags: PLAIN_TAGS },
    '/login': { title: SITE_TITLE, tags: PLAIN_TAGS },
    '/feed': {
      title: FEED_TITLE,
      tags: [
        `description=${FEED_DESCRIPTION}`, `og:description=${FEED_DESCRIPTION}`, 'og:image:height=512', 'og:image:width=512', `og:image=${ICON}`,
        'og:site_name=Clarity Pledge', `og:title=${FEED_TITLE}`, 'og:type=website', `og:url=${BASE}`, 'robots=index, follow', `title=${FEED_TITLE}`,
        'twitter:card=summary_large_image', `twitter:description=${FEED_DESCRIPTION}`, `twitter:image=${ICON}`, `twitter:title=${FEED_TITLE}`, `twitter:url=${BASE}`,
      ],
    },
  };
  for (const [p, want] of Object.entries(TAGS)) {
    test(`${p}: the other tags match the live site`, async ({ page }) => {
      await page.goto(p);
      await page.waitForLoadState('networkidle');
      await expect.poll(() => tagList(page)).toEqual(want.tags);
      await expect(page).toHaveTitle(want.title);
      expect(await canonicalHrefs(page)).toEqual([BASE]);
    });
  }

  test('an unknown address below an event shows the 404 page, noindex with no canonical', async ({ page }) => {
    await page.goto('/events/p1764-none/unknown');
    await expect(page.getByText('Page not found')).toBeVisible({ timeout: 15000 });
    await expect.poll(() => robotsContents(page), { timeout: 15000 }).toEqual(['noindex, nofollow']);
    expect(await canonicalHrefs(page)).toEqual([]);
  });

  test('an unknown page is noindex with no canonical', async ({ page }) => {
    await page.goto('/this-page-does-not-exist-p1764');
    await expect(page.getByText('Page not found')).toBeVisible();
    await expect.poll(() => robotsContents(page)).toEqual(['noindex, nofollow']);
    expect(await canonicalHrefs(page)).toEqual([]);
  });

  test('moving from the 404 page to a real page clears noindex and restores one canonical', async ({ page }) => {
    await page.goto('/this-page-does-not-exist-p1764');
    await expect.poll(() => robotsContents(page)).toEqual(['noindex, nofollow']);
    await page.getByRole('link', { name: 'Back to home' }).click();
    await page.waitForLoadState('networkidle');
    await expect.poll(() => robotsContents(page)).toEqual(['index, follow']);
    await expect.poll(() => canonicalHrefs(page)).toEqual([BASE]);
  });
});

// Missing things: the not-found text each page shows, and what the page tells search engines.
const MISSING_PAGES = [
  { name: 'event', url: () => `/events/p1764-${randomUUID().slice(0, 8)}`, missing: 'Event Not Found', failed: /Event Not Found/ },
  { name: 'group', url: () => `/groups/p1764-${randomUUID().slice(0, 8)}`, missing: 'Group not found', failed: /Group not found|Something went wrong/ },
  { name: 'profile', url: () => `/p/p1764-${randomUUID().slice(0, 8)}`, missing: 'Profile Not Found', failed: /Profile Not Found|Something went wrong/ },
  { name: 'point', url: () => `/point/${randomUUID()}`, missing: 'Point not found', failed: /Point not found|Failed to load point/ },
  { name: 'story', url: () => `/story/${randomUUID()}`, missing: 'Story not found', failed: /Story not found|Failed to load story/ },
] as const;

test.describe('P1764 missing pages in a real browser', () => {
  for (const kind of MISSING_PAGES) {
    test(`${kind.name}: missing -> not-found text, noindex, no canonical`, async ({ page }) => {
      await page.goto(kind.url());
      await expect(page.getByText(kind.missing).first()).toBeVisible({ timeout: 15000 });
      await expect.poll(() => robotsContents(page), { timeout: 15000 }).toEqual(['noindex, nofollow']);
      expect(await canonicalHrefs(page)).toEqual([]);
    });

    test(`${kind.name}: every database call answers 500 -> never noindex, one canonical`, async ({ page }) => {
      // Event, point and story pages answer a failed read with the app's own "You're offline" view,
      // after the offline cache layer gives up (up to 15s for a slow answer).
      test.setTimeout(75_000);
      await page.route('**/rest/v1/**', (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: '500', message: 'p1764 simulated outage' }) }),
      );
      await page.goto(kind.url());
      await expect(page.getByText(new RegExp(`${kind.failed.source}|You're offline`)).first()).toBeVisible({ timeout: 40000 });
      await page.waitForTimeout(3000);
      const robots = await robotsContents(page);
      expect(robots).toHaveLength(1);
      expect(robots[0]).not.toContain('noindex');
      expect(await canonicalHrefs(page)).toHaveLength(1);
    });
  }
});

test.describe('P1764 seeded pages', () => {
  let host: TestUser;
  let hidden: TestEvent;
  let visible: TestEvent;
  let org: TestOrganization;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    host = await createTestUser({ name: 'P1764 Host' });
    const inAWeek = new Date(Date.now() + 7 * 24 * 3600 * 1000);
    hidden = await createTestEvent(host.user.id, inAWeek, { title: 'P1764 Friends Evening', isHidden: true });
    visible = await createTestEvent(host.user.id, inAWeek, { title: 'P1764 Open Evening' });
    org = await createTestOrganization({ name: 'P1764 Group', hasEvents: true });
  });

  test.afterAll(async () => {
    if (hidden) await deleteTestEvent(hidden.id);
    if (visible) await deleteTestEvent(visible.id);
    if (org) await deleteTestOrganization(org.id);
    if (host) await deleteTestUser(host.user.id);
  });

  test('a hidden event opened by its link is noindex with no canonical, and shows its title', async ({ page }) => {
    await page.goto(`/events/${hidden.slug}`);
    await expect(page.getByRole('heading', { name: hidden.title })).toBeVisible({ timeout: 15000 });
    await expect.poll(() => robotsContents(page)).toEqual(['noindex, nofollow']);
    expect(await canonicalHrefs(page)).toEqual([]);
  });

  test('a visible event has exactly one canonical, the homepage, and is not noindex', async ({ page }) => {
    await page.goto(`/events/${visible.slug}`);
    await expect(page.getByRole('heading', { name: visible.title })).toBeVisible({ timeout: 15000 });
    await expect.poll(() => canonicalHrefs(page)).toEqual([BASE]);
    const robots = await robotsContents(page);
    expect(await tagList(page)).toEqual(['description=Join professionals worldwide in a public commitment to clear, honest communication. Sign the pledge, get your shareable certificate, and collect endorsements from colleagues.', 'robots=index, follow', 'title=Clarity Pledge - Commit to Clear Communication']);
    expect(robots).toHaveLength(1);
    expect(robots[0]).not.toContain('noindex');
  });

  test('a group page on its Events tab names itself', async ({ page }) => {
    await page.goto(`/groups/${org.slug}?tab=events`);
    await expect(page.getByRole('heading', { name: org.name }).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('tab', { name: 'Events' })).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => canonicalHrefs(page)).toEqual([`${BASE}/groups/${org.slug}`]);
    const robots = await robotsContents(page);
    expect(robots).toHaveLength(1);
    expect(robots[0]).not.toContain('noindex');
  });
});
