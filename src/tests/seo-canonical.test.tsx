/**
 * Canary — canonical and robots are owned by SEO (and NoIndex), starting from the REAL head.
 *
 * index.html ships no canonical and one static robots tag; at startup the app adds the homepage
 * canonical (ensureHomepageCanonical, called from main.tsx before the first render). These tests
 * build the head from the real index.html and do the same, so a canonical added back to
 * index.html, a second canonical, or a noindex that outlives its page fails here.
 *
 * Why the tags are set imperatively: React 19 hoists <link> itself, so a canonical inside <Helmet>
 * is owned by React, never deduped, and lands as a SECOND tag next to another. Crawlers discard a
 * page with two canonicals. The "exactly one" assertions are load-bearing.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { describe, it, expect, beforeEach } from 'vitest';
import type { ReactNode } from 'react';

import { SEO } from '@/app/components/seo';
import { NoIndex } from '@/app/components/no-index';
import { ensureHomepageCanonical } from '@/app/components/seo-head';

const BASE = 'https://claritypledge.com';
const INDEX_HTML = readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');

const canonicals = () => [...document.querySelectorAll('link[rel="canonical"]')];
const robots = () => [...document.querySelectorAll('meta[name="robots"]')];
const canonicalHref = () => canonicals()[0]?.getAttribute('href') ?? null;
const robotsContent = () => robots()[0]?.getAttribute('content') ?? null;

/** The head the browser starts from: index.html's own head, scripts stripped. */
function loadRealHead() {
  const parsed = new DOMParser().parseFromString(INDEX_HTML, 'text/html');
  parsed.head.querySelectorAll('script').forEach((s) => s.remove());
  document.head.innerHTML = parsed.head.innerHTML;
}

function startUp() {
  loadRealHead();
  ensureHomepageCanonical();
}

const wrap = (node: ReactNode) => <HelmetProvider>{node}</HelmetProvider>;

type State = 'url' | 'no-url' | 'no-seo' | 'noindex' | 'NoIndex';
const STATES: State[] = ['url', 'no-url', 'no-seo', 'noindex', 'NoIndex'];

const element = (s: State): ReactNode => {
  switch (s) {
    case 'url': return <SEO title="Co-Founders" url="/founder" />;
    case 'no-url': return <SEO title="Something" />;
    case 'no-seo': return <div />;
    case 'noindex': return <SEO title="Hidden" url="/events/hidden" noIndex />;
    case 'NoIndex': return <NoIndex />;
  }
};

const EXPECTED: Record<State, { canonical: string | null; robots: string }> = {
  url: { canonical: `${BASE}/founder`, robots: 'index, follow' },
  'no-url': { canonical: BASE, robots: 'index, follow' },
  'no-seo': { canonical: BASE, robots: 'index, follow' },
  noindex: { canonical: null, robots: 'noindex, nofollow' },
  NoIndex: { canonical: null, robots: 'noindex, nofollow' },
};

function expectHead(s: State) {
  expect(canonicals(), `${s}: canonical count`).toHaveLength(EXPECTED[s].canonical === null ? 0 : 1);
  expect(canonicalHref(), `${s}: canonical`).toBe(EXPECTED[s].canonical);
  expect(robots(), `${s}: robots count`).toHaveLength(1);
  expect(robotsContent(), `${s}: robots`).toBe(EXPECTED[s].robots);
}

describe('index.html', () => {
  it('ships no canonical, so no page can first claim to be the homepage', () => {
    const parsed = new DOMParser().parseFromString(INDEX_HTML, 'text/html');
    expect(parsed.querySelectorAll('link[rel="canonical"]')).toHaveLength(0);
  });

  it('ships one static robots tag, indexable', () => {
    const parsed = new DOMParser().parseFromString(INDEX_HTML, 'text/html');
    const tags = [...parsed.querySelectorAll('meta[name="robots"]')];
    expect(tags).toHaveLength(1);
    expect(tags[0].getAttribute('content')).toBe('index, follow');
  });
});

describe('startup', () => {
  beforeEach(startUp);

  it('adds exactly one homepage canonical, and only when none exists', () => {
    expect(canonicals()).toHaveLength(1);
    expect(canonicalHref()).toBe(BASE);
    ensureHomepageCanonical();
    expect(canonicals()).toHaveLength(1);
  });
});

describe('tags created by SEO are not claimed by react-helmet-async', () => {
  it('a canonical added at startup or by SEO carries no data-rh (Helmet removes tags that do)', () => {
    document.head.innerHTML = '<meta name="viewport" content="x">';
    ensureHomepageCanonical();
    expect(canonicals()[0].hasAttribute('data-rh')).toBe(false);
    render(wrap(<SEO title="Co-Founders" url="/founder" />));
    expect(canonicals()[0].hasAttribute('data-rh')).toBe(false);
    expect(robots()[0].hasAttribute('data-rh')).toBe(false); // created because the head had none
  });
});

describe('SEO canonical is per-route, never the hardcoded site root', () => {
  beforeEach(startUp);

  it('sets the canonical to the route url, replacing the startup homepage tag', () => {
    render(wrap(<SEO title="Co-Founders" url="/founder" />));
    expect(canonicalHref()).toBe(`${BASE}/founder`);
  });

  it('leaves exactly ONE canonical tag, never appends a second', () => {
    render(wrap(<SEO title="Coaches" url="/coach" />));
    expect(canonicalHref()).toBe(`${BASE}/coach`);
    expect(canonicals()).toHaveLength(1);
  });

  it('a route passing no url canonicalises to the site root', () => {
    render(wrap(<SEO title="Something" />));
    expect(canonicalHref()).toBe(BASE);
    expect(canonicals()).toHaveLength(1);
  });

  it('a noindex page has no canonical and says noindex', () => {
    render(wrap(<SEO title="Hidden" url="/events/hidden" noIndex />));
    expectHead('noindex');
  });
});

describe('every transition between SEO with url, SEO without, no SEO, noindex and NoIndex', () => {
  beforeEach(startUp);

  it.each(STATES)('%s alone gives its head', (s) => {
    render(wrap(element(s)));
    expectHead(s);
  });

  it.each(STATES.flatMap((from) => STATES.map((to) => [from, to] as const)))('%s then %s', (from, to) => {
    const { rerender } = render(wrap(element(from)));
    expectHead(from);
    rerender(wrap(element(to)));
    expectHead(to);
  });

  it('a noindex page then a real page: robots clears, the canonical returns', () => {
    const first = render(wrap(<SEO title="Hidden" url="/events/hidden" noIndex />));
    expect(robotsContent()).toBe('noindex, nofollow');
    first.unmount();
    expect(robotsContent()).toBe('index, follow');
    expect(canonicalHref()).toBe(BASE);
    render(wrap(<SEO title="Real" url="/about" />));
    expect(canonicalHref()).toBe(`${BASE}/about`);
    expect(canonicals()).toHaveLength(1);
    expect(robots()).toHaveLength(1);
    expect(robotsContent()).toBe('index, follow');
  });

  it('flipping noIndex on the same SEO element updates in place, both ways', () => {
    const { rerender } = render(wrap(<SEO title="Event" url="/events/x" />));
    expect(canonicalHref()).toBe(`${BASE}/events/x`);
    rerender(wrap(<SEO title="Event" url="/events/x" noIndex />));
    expect(canonicals()).toHaveLength(0);
    expect(robotsContent()).toBe('noindex, nofollow');
    expect(robots()).toHaveLength(1);
    rerender(wrap(<SEO title="Event" url="/events/x" />));
    expect(canonicalHref()).toBe(`${BASE}/events/x`);
    expect(canonicals()).toHaveLength(1);
    expect(robotsContent()).toBe('index, follow');
    expect(robots()).toHaveLength(1);
  });

  it('robots appears with noindex and clears on unmount, never leaving two tags', () => {
    const view = render(wrap(<NoIndex />));
    expect(robots()).toHaveLength(1);
    expect(robotsContent()).toBe('noindex, nofollow');
    view.unmount();
    expect(robots()).toHaveLength(1);
    expect(robotsContent()).toBe('index, follow');
    expect(canonicalHref()).toBe(BASE);
  });
});
