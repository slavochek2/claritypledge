/**
 * P1764: the sitemap lists exactly the approved pages, none private, none a redirect, and each
 * page's own source names itself with an SEO url and no noIndex. Also the /cm description and
 * the shared source count.
 */
import { readFileSync } from 'node:fs';
import { plainSource } from './helpers/plain-source';
import path from 'node:path';
import { createElement } from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { ChiangMaiCard } from '@/app/components/events/chiang-mai-card';

import { LANDING_REDIRECTS } from '@/app/routes/landing-redirects';
import { ROUTE_VISIBILITY } from '../../scripts/lib/search-visibility';
import { CALENDAR_SOURCE_COUNT } from '@/lib/calendar-source-count';

const read = (rel: string) => plainSource(readFileSync(path.join(process.cwd(), rel), 'utf8'));

const APPROVED = [
  '/builders', '/communities', '/hiring', '/founder', '/coach', '/pricing', '/manifesto', '/about',
  '/sign-pledge', '/pledgers', '/groups', '/cm', '/privacy-policy', '/terms-of-service',
];

// The component that renders each page and sets its SEO.
const PAGE_SOURCE: Record<string, string> = {
  '/builders': 'src/app/pages/build-right-thing-landing.tsx',
  '/communities': 'src/app/pages/communities-page.tsx',
  '/hiring': 'src/app/pages/program-page.tsx',
  '/founder': 'src/app/pages/old-landing-2.tsx',
  '/coach': 'src/app/pages/coach-partnership-page.tsx',
  '/pricing': 'src/app/pages/offers-page.tsx',
  '/manifesto': 'src/app/pages/full-article-page.tsx',
  '/about': 'src/app/pages/about-page.tsx',
  '/sign-pledge': 'src/app/pages/sign-pledge-page.tsx',
  '/pledgers': 'src/app/pages/clarity-pledgers-page.tsx',
  '/groups': 'src/app/pages/org-directory-page.tsx',
  '/cm': 'src/app/pages/chiang-mai-page.tsx',
  '/privacy-policy': 'src/app/pages/privacy-policy-page.tsx',
  '/terms-of-service': 'src/app/pages/terms-of-service-page.tsx',
};

const sitemap = read('public/sitemap.xml');
const listed = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);
const listedPaths = listed.map((u) => u.replace('https://claritypledge.com', ''));

describe('P1764 sitemap', () => {
  it('lists exactly the approved pages, in order, on the canonical host', () => {
    expect(listed.every((u) => u.startsWith('https://claritypledge.com/'))).toBe(true);
    expect(listedPaths).toEqual(APPROVED);
  });

  it('lists no private page and no page that redirects', () => {
    const redirects = [...LANDING_REDIRECTS.map(([from]) => from), ...(JSON.parse(read('vercel.json')).redirects as { source: string; has?: unknown[] }[])
      .filter((r) => !r.has).map((r) => r.source)];
    for (const p of listedPaths) {
      expect(ROUTE_VISIBILITY[p], p).toBe('public');
      expect(redirects, p).not.toContain(p);
    }
  });

  it('lists neither /feed nor /', () => {
    expect(listedPaths).not.toContain('/feed');
    expect(listedPaths).not.toContain('/');
  });

  it.each(APPROVED.map((p) => [p]))('%s: its page sets SEO with that url and no noIndex', (p) => {
    const src = read(PAGE_SOURCE[p]);
    expect(src).toContain(`url="${p}"`);
    const seoBlock = src.slice(src.lastIndexOf('<SEO', src.indexOf(`url="${p}"`)), src.indexOf('/>', src.indexOf(`url="${p}"`)));
    expect(seoBlock).not.toMatch(/noIndex/);
  });
});

describe('P1764 /cm description and source count', () => {
  it('shares one count between the page and the events card', () => {
    expect(CALENDAR_SOURCE_COUNT).toBe(75);
    expect(read('src/app/pages/chiang-mai-page.tsx')).toContain('CALENDAR_SOURCE_COUNT');
    const card = read('src/app/components/events/chiang-mai-card.tsx');
    expect(card).toContain('CALENDAR_SOURCE_COUNT');
    expect(card).not.toMatch(/\b75\b/);
  });

  it('the card still shows the same words and the same number', () => {
    render(createElement(MemoryRouter, null, createElement(ChiangMaiCard, { hasEvents: false })));
    expect(screen.getByText('One calendar, collected from 75 sources')).toBeTruthy();
  });

  it('the page description is the approved sentence; the card words are unchanged', () => {
    const page = read('src/app/pages/chiang-mai-page.tsx');
    expect(page).toContain('description={`Events in Chiang Mai, collected from ${CALENDAR_SOURCE_COUNT} sources in one calendar.`}');
    expect(read('src/app/components/events/chiang-mai-card.tsx')).toContain('`One calendar, collected from ${CALENDAR_SOURCE_COUNT} sources`');
    expect(`Events in Chiang Mai, collected from ${CALENDAR_SOURCE_COUNT} sources in one calendar.`).toBe(
      'Events in Chiang Mai, collected from 75 sources in one calendar.',
    );
  });
});
