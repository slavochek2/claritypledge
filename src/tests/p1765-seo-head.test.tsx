/**
 * P1765: SEO hands the build the same values it writes to the document, and moving away from a
 * page the build filled in leaves nothing of it behind, whatever the next page is. Uses the REAL
 * react-helmet-async (the shared setup mocks it).
 */
import { readFileSync } from 'node:fs';
import { useEffect } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { HelmetProvider } from 'react-helmet-async';
import { SEO } from '@/app/components/seo';
import { NoIndex } from '@/app/components/no-index';
import { SeoCollectorContext } from '@/app/components/seo-collector';
import { DEFAULT_TITLE, buildSeoHead, type SeoHeadValues } from '@/app/components/seo-values';
import { BASE_URL, INDEX_HTML_DESCRIPTION, INDEX_HTML_TITLE, clearFilledHead } from '@/app/components/seo-head';
import { FilledHeadCleanup } from '@/app/components/layout/filled-head-cleanup';

vi.mock('react-helmet-async', async () => await vi.importActual('react-helmet-async'));

const INDEX = readFileSync('index.html', 'utf8');
const metaOf = (name: string) => new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(INDEX)?.[1];

function resetPlainHead() {
  document.head.innerHTML = '';
  document.title = INDEX_HTML_TITLE;
  const add = (html: string) => document.head.insertAdjacentHTML('beforeend', html);
  add(`<meta name="title" content="${INDEX_HTML_TITLE}" />`);
  add(`<meta name="description" content="${INDEX_HTML_DESCRIPTION}" />`);
  add('<meta name="robots" content="index, follow" />');
}

/** The head a filled /filled-page would arrive with. */
function fillHead(path: string, title: string, description: string) {
  document.title = title;
  document.querySelector('meta[name="title"]')!.setAttribute('content', title);
  document.querySelector('meta[name="title"]')!.setAttribute('data-filled', '');
  document.querySelector('meta[name="description"]')!.setAttribute('content', description);
  document.querySelector('meta[name="description"]')!.setAttribute('data-filled', '');
  const add = (html: string) => document.head.insertAdjacentHTML('beforeend', html);
  add(`<link rel="canonical" href="${BASE_URL}${path}" data-filled />`);
  add(`<meta property="og:url" content="${BASE_URL}${path}" data-filled />`);
  add(`<meta property="og:title" content="${title}" data-filled />`);
  add(`<meta name="twitter:title" content="${title}" data-filled />`);
  add(`<script type="application/ld+json" data-filled>{"url":"${BASE_URL}${path}"}</script>`);
  add('<style data-filled>#root[data-filled]{position:relative}</style>');
  document.title = title;
}

const content = (sel: string) => [...document.querySelectorAll(sel)].map((e) => e.getAttribute('content'));
const hrefs = () => [...document.querySelectorAll('link[rel="canonical"]')].map((e) => e.getAttribute('href'));

beforeEach(resetPlainHead);

describe('constants stand for index.html', () => {
  it('the default title and description are the ones index.html ships', () => {
    expect(INDEX).toContain(`<title>${INDEX_HTML_TITLE}</title>`);
    expect(metaOf('title')).toBe(INDEX_HTML_TITLE);
    expect(metaOf('description')).toBe(INDEX_HTML_DESCRIPTION);
    expect(DEFAULT_TITLE).toBe(INDEX_HTML_TITLE);
  });
});

describe('the collector gets what the document gets', () => {
  it('hands over the same title, tags, canonical and robots that SEO writes', async () => {
    let got: SeoHeadValues | null = null;
    render(
      <HelmetProvider>
        <SeoCollectorContext.Provider value={{ collect: (v) => { got = v; } }}>
          <SEO title="Thing" description="About a thing" url="/thing" />
        </SeoCollectorContext.Provider>
      </HelmetProvider>,
    );
    expect(got).not.toBeNull();
    const values = got as unknown as SeoHeadValues;
    // Read the tags before Helmet's own frame-delayed commit: in jsdom that commit drops data-rh
    // metas SEO added, which a real browser does not (checked in Chromium on the built site).
    expect(document.title).toBe(values.title);
    for (const m of values.metas) {
      expect(content(`meta[${m.attr}="${m.key}"]`), m.key).toEqual([m.content]);
    }
    expect(hrefs()).toEqual([values.canonical]);
    expect(content('meta[name="robots"]')).toEqual([values.robots]);
    expect(values).toEqual(buildSeoHead({ title: 'Thing', description: 'About a thing', url: '/thing' }));
  });

  it('a noindex page has robots noindex and no canonical, in the values and in the document', () => {
    let got: SeoHeadValues | null = null;
    render(
      <HelmetProvider>
        <SeoCollectorContext.Provider value={{ collect: (v) => { got = v; } }}>
          <SEO title="Hidden" url="/hidden" noIndex />
        </SeoCollectorContext.Provider>
      </HelmetProvider>,
    );
    expect((got as unknown as SeoHeadValues).canonical).toBeNull();
    expect(hrefs()).toEqual([]);
    expect(content('meta[name="robots"]')).toEqual(['noindex, nofollow']);
  });
});

let go: (to: string) => void = () => undefined;
function Nav() {
  const navigate = useNavigate();
  useEffect(() => { go = (to) => navigate(to); }, [navigate]);
  return null;
}
function OwnTitle() {
  useEffect(() => { document.title = 'Set by the page itself'; }, []);
  return <p>own</p>;
}

function App({ start }: { start: string }) {
  return (
    <HelmetProvider>
      <MemoryRouter initialEntries={[start]}>
        <Nav />
        <FilledHeadCleanup />
        <Routes>
          <Route path="/a" element={<SEO title="A" description="Description A" url="/a" />} />
          <Route path="/b" element={<SEO title="B" description="Description B" url="/b" />} />
          <Route path="/plain" element={<p>no seo here</p>} />
          <Route path="/plain2" element={<p>no seo either</p>} />
          <Route path="/own" element={<OwnTitle />} />
          <Route path="/noindex" element={<NoIndex />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>
  );
}

const nav = (to: string) => act(async () => { go(to); await new Promise((r) => setTimeout(r, 30)); });

function expectPlainHead() {
  expect(document.title).toBe(INDEX_HTML_TITLE);
  expect(content('meta[name="title"]')).toEqual([INDEX_HTML_TITLE]);
  expect(content('meta[name="description"]')).toEqual([INDEX_HTML_DESCRIPTION]);
  expect(hrefs()).toEqual([BASE_URL]);
  expect(content('meta[name="robots"]')).toEqual(['index, follow']);
  expect(document.querySelectorAll('meta[property^="og:"], meta[name^="twitter:"]')).toHaveLength(0);
  expect(document.querySelectorAll('[data-filled]')).toHaveLength(0);
  expect(document.querySelectorAll('script[type="application/ld+json"]')).toHaveLength(0);
}

describe('leaving a filled page', () => {
  it('its own SEO replaces the filled head when the app takes over', async () => {
    fillHead('/a', 'A | Clarity Pledge', 'Description A');
    render(<App start="/a" />);
    await waitFor(() => expect(document.querySelectorAll('[data-filled]')).toHaveLength(0));
    expect(hrefs()).toEqual([`${BASE_URL}/a`]);
    expect(content('meta[name="description"]')).toEqual(['Description A']);
    expect(content('meta[property="og:url"]')).toEqual([`${BASE_URL}/a`]);
    await waitFor(() => expect(document.title).toBe('A | Clarity Pledge'));
  });

  it('to a page with no SEO: back to the plain head, nothing old left', async () => {
    fillHead('/a', 'A | Clarity Pledge', 'Description A');
    render(<App start="/a" />);
    await waitFor(() => expect(document.title).toBe('A | Clarity Pledge'));
    await nav('/plain');
    await waitFor(() => expectPlainHead());
  });

  it('to another page with SEO: only the new page shows', async () => {
    fillHead('/a', 'A | Clarity Pledge', 'Description A');
    render(<App start="/a" />);
    await waitFor(() => expect(document.title).toBe('A | Clarity Pledge'));
    await nav('/b');
    await waitFor(() => expect(document.title).toBe('B | Clarity Pledge'));
    expect(hrefs()).toEqual([`${BASE_URL}/b`]);
    expect(content('meta[name="description"]')).toEqual(['Description B']);
    expect(content('meta[property="og:url"]')).toEqual([`${BASE_URL}/b`]);
    expect(document.querySelectorAll('meta[name="title"], meta[name="description"]')).toHaveLength(2);
  });

  it('a page with no SEO that sets its own title wins', async () => {
    fillHead('/a', 'A | Clarity Pledge', 'Description A');
    render(<App start="/a" />);
    await waitFor(() => expect(document.title).toBe('A | Clarity Pledge'));
    await nav('/own');
    await waitFor(() => expect(document.title).toBe('Set by the page itself'));
  });

  it('a filled head with no SEO page on top goes at the first change of address, not before', async () => {
    fillHead('/x', 'X | Clarity Pledge', 'Description X');
    render(<App start="/plain" />);
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelectorAll('[data-filled]').length).toBeGreaterThan(0);
    expect(hrefs()).toEqual([`${BASE_URL}/x`]);
    await nav('/plain2');
    await waitFor(() => expectPlainHead());
  });

  it('leaving a noindex page restores the plain head', async () => {
    render(<App start="/noindex" />);
    await waitFor(() => expect(content('meta[name="robots"]')).toEqual(['noindex, nofollow']));
    expect(hrefs()).toEqual([]);
    await nav('/plain');
    await waitFor(() => expectPlainHead());
  });

  it('SEO to no-SEO page, no filled page involved: description and title no longer stick', async () => {
    render(<App start="/a" />);
    await waitFor(() => expect(document.title).toBe('A | Clarity Pledge'));
    await nav('/plain');
    await waitFor(() => expectPlainHead());
  });

  it('clearFilledHead is a no-op without filled tags and safe to repeat', () => {
    document.title = 'Keep me';
    clearFilledHead();
    clearFilledHead();
    expect(document.title).toBe('Keep me');
    fillHead('/a', 'A', 'D');
    clearFilledHead();
    clearFilledHead();
    expect(document.title).toBe(INDEX_HTML_TITLE);
    expect(document.querySelectorAll('[data-filled]')).toHaveLength(0);
    expect(hrefs()).toEqual([BASE_URL]);
    expect(document.querySelectorAll('meta[name="description"]')).toHaveLength(1);
  });
});
