/**
 * P1764: a "not found" view marks the page noindex only when the database confirms there is no
 * such thing. A failed request (a 500, a thrown network error) never does.
 *
 * Layers:
 *  - confirm-missing and MissingNoIndex run against a stubbed Supabase CLIENT, so the real
 *    event service, profile reads and slug lookups decide "missing" versus "could not read".
 *  - The group page is rendered for real (its data service stubbed) and its head is read.
 *  - The event, profile, point and story pages are large, so for those the test pins WHERE each
 *    page mounts MissingNoIndex (the right branch, and never the error branches), as source
 *    structure. That part reads text; it does not render those four pages.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, waitFor, act } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';

const db = vi.hoisted(() => ({ mode: 'missing' as 'missing' | 'exists' | 'error' | 'throw', calls: [] as string[] }));

vi.mock('@/lib/supabase', () => {
  const result = (last: string) => {
    if (db.mode === 'throw') throw new Error('network down');
    if (db.mode === 'error') return { data: null, error: { code: '500', message: 'boom' }, status: 500 };
    if (db.mode === 'exists') {
      if (last === 'contains') return { data: [{ id: 'row-1', system_tags: ['st1', 'v1'] }], error: null };
      return { data: { id: 'row-1' }, error: null };
    }
    if (last === 'single') return { data: null, error: { code: 'PGRST116', message: 'no rows' } };
    if (last === 'contains') return { data: [], error: null };
    return { data: null, error: null };
  };
  const builder = (table: string) => {
    let last = '';
    db.calls.push(table);
    const b: unknown = new Proxy({}, {
      get(_t, prop: string) {
        if (prop === 'then') {
          return (resolve: (v: unknown) => void, reject: (e: unknown) => void) => {
            try { resolve(result(last)); } catch (e) { reject(e); }
          };
        }
        return () => { last = prop; return b; };
      },
    });
    return b;
  };
  return { supabase: { from: (t: string) => builder(t), rpc: (fn: string) => builder(fn) } };
});

vi.mock('@/app/data/events-service', async () => {
  const real = await import('@/app/data/events-service-real');
  return { eventsService: real.realEventsService };
});

vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

import { confirmMissing, type MissingKind } from '@/app/data/confirm-missing';
import { MissingNoIndex } from '@/app/components/missing-no-index';
import { PointLoadError } from '@/app/pages/point-load-error';
import { StoryLoadError } from '@/app/pages/story-load-error';
import { ProfileNotFound } from '@/app/pages/profile-not-found';
import { SEO } from '@/app/components/seo';
import { ensureHomepageCanonical } from '@/app/components/seo-head';

const BASE = 'https://claritypledge.com';
const UUID = '0b8f6a52-6d3c-4e55-9a41-3b5f0f6f9c11';
const INDEX_HTML = readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), 'utf8');

const robotsContent = () => document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null;
const canonicalCount = () => document.querySelectorAll('link[rel="canonical"]').length;

function startUp() {
  const parsed = new DOMParser().parseFromString(INDEX_HTML, 'text/html');
  parsed.head.querySelectorAll('script').forEach((s) => s.remove());
  document.head.innerHTML = parsed.head.innerHTML;
  ensureHomepageCanonical();
}

beforeEach(() => {
  db.mode = 'missing';
  db.calls = [];
  startUp();
});

describe('MissingNoIndex on coming back to an address', () => {
  it('an old "missing" answer is not reused when the new check fails', async () => {
    const other = '1b8f6a52-6d3c-4e55-9a41-3b5f0f6f9c11';
    const { rerender } = render(<MissingNoIndex kind="point" id={UUID} />);
    await waitFor(() => expect(robotsContent()).toBe('noindex, nofollow'));
    db.mode = 'error';
    rerender(<MissingNoIndex kind="point" id={other} />);
    await act(async () => { await Promise.resolve(); });
    rerender(<MissingNoIndex kind="point" id={UUID} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(robotsContent()).toBe('index, follow');
    expect(canonicalCount()).toBe(1);
  });
});

const ID_FOR: Record<MissingKind, string> = { event: 'no-such-event', profile: 'nobody-here', point: UUID, story: UUID };

describe('confirmMissing at the Supabase boundary', () => {
  it.each(['event', 'profile', 'point', 'story'] as MissingKind[])('%s: the database says there is none -> confirmed missing', async (kind) => {
    expect(await confirmMissing(kind, ID_FOR[kind])).toBe(true);
  });

  it.each(['event', 'profile', 'point', 'story'] as MissingKind[])('%s: a simulated 500 is not confirmed', async (kind) => {
    db.mode = 'error';
    expect(await confirmMissing(kind, ID_FOR[kind])).toBe(false);
  });

  it.each(['event', 'profile', 'point', 'story'] as MissingKind[])('%s: a thrown network error is not confirmed', async (kind) => {
    db.mode = 'throw';
    expect(await confirmMissing(kind, ID_FOR[kind])).toBe(false);
  });

  it('a profile id that is a UUID is also looked up by id before it counts as missing', async () => {
    expect(await confirmMissing('profile', UUID)).toBe(true);
    expect(db.calls).toContain('get_profile_by_slug');
    expect(db.calls).toContain('get_profile_by_id');
  });

  it('a story or point slug that cannot resolve is missing without a query; a resolvable one asks the database', async () => {
    expect(await confirmMissing('point', 'not-a-slug')).toBe(true);
    expect(await confirmMissing('story', 'st1-a')).toBe(true); // stories have no -a form
    expect(db.calls).toEqual([]);
    expect(await confirmMissing('story', 'st7')).toBe(true);
    expect(db.calls).toEqual(['stories']);
  });

  it('a point slug that exists is not missing, and "-a" asks for the misunderstanding point', async () => {
    db.mode = 'exists';
    expect(await confirmMissing('point', 'st1')).toBe(false);
    expect(await confirmMissing('point', 'st1-a')).toBe(true); // only a main point carries st1
    expect(await confirmMissing('story', 'st1')).toBe(false);
    expect(await confirmMissing('point', UUID)).toBe(false);
    expect(await confirmMissing('story', UUID)).toBe(false);
  });
});

describe('MissingNoIndex marks the head only on confirmation', () => {
  const view = (kind: MissingKind, id: string | undefined) => (
    <HelmetProvider><MissingNoIndex kind={kind} id={id} /></HelmetProvider>
  );

  it.each(['event', 'profile', 'point', 'story'] as MissingKind[])('%s: confirmed missing -> noindex, no canonical', async (kind) => {
    render(view(kind, ID_FOR[kind]));
    await waitFor(() => expect(robotsContent()).toBe('noindex, nofollow'));
    expect(canonicalCount()).toBe(0);
  });

  it.each(['event', 'profile', 'point', 'story'] as MissingKind[])('%s: a simulated 500 -> nothing changes', async (kind) => {
    db.mode = 'error';
    render(view(kind, ID_FOR[kind]));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(robotsContent()).toBe('index, follow');
    expect(document.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
  });

  it('offline (a thrown error) marks nothing', async () => {
    db.mode = 'throw';
    render(view('event', 'x'));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(robotsContent()).toBe('index, follow');
  });

  it('restores the head when it unmounts', async () => {
    const v = render(view('event', 'gone'));
    await waitFor(() => expect(robotsContent()).toBe('noindex, nofollow'));
    v.unmount();
    expect(robotsContent()).toBe('index, follow');
    expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(BASE);
  });

  it('never shows the previous id\'s answer for a new id', async () => {
    const v = render(view('event', 'gone'));
    await waitFor(() => expect(robotsContent()).toBe('noindex, nofollow'));
    db.mode = 'error';
    v.rerender(view('event', 'other'));
    expect(robotsContent()).toBe('index, follow');
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(robotsContent()).toBe('index, follow');
  });

  it('an answer that arrives after the id changed is ignored', async () => {
    const mod = await import('@/app/data/confirm-missing');
    const slow = vi.spyOn(mod, 'confirmMissing');
    let release: (v: boolean) => void = () => {};
    slow.mockImplementationOnce(() => new Promise<boolean>((r) => { release = r; }));
    const v = render(view('event', 'first'));
    db.mode = 'error';
    v.rerender(view('event', 'second'));
    await act(async () => { release(true); await new Promise((r) => setTimeout(r, 20)); });
    expect(robotsContent()).toBe('index, follow');
    slow.mockRestore();
  });

  it('does nothing without an id', async () => {
    render(view('event', undefined));
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(robotsContent()).toBe('index, follow');
    expect(db.calls).toEqual([]);
  });
});

describe('the group page (rendered for real)', () => {
  const org = vi.hoisted(() => ({ get: vi.fn() }));

  vi.mock('@/app/data/organizations-service', () => ({
    organizationsService: new Proxy({}, { get: (_t, prop) => (prop === 'getOrganizationBySlug' ? org.get : vi.fn().mockResolvedValue([])) }),
  }));
  vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user: null, session: null }) }));

  async function renderGroup() {
    const { OrgPage } = await import('@/app/pages/org-page');
    return render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/groups/nope']}>
          <Routes><Route path="/groups/:slug" element={<OrgPage />} /></Routes>
        </MemoryRouter>
      </HelmetProvider>,
    );
  }

  it('a group the database does not have is noindex with no canonical', async () => {
    org.get.mockResolvedValue(null);
    const v = await renderGroup();
    await waitFor(() => expect(v.container.textContent).toContain('Group not found'));
    // The tag is set in an effect, which can run just after the text appears.
    await waitFor(() => expect(robotsContent()).toBe('noindex, nofollow'));
    expect(canonicalCount()).toBe(0);
  });

  it('a simulated 500 shows the retry view and does not say noindex', async () => {
    org.get.mockRejectedValue(new Error('500'));
    const v = await renderGroup();
    await waitFor(() => expect(v.container.textContent).toContain('Retry'));
    expect(v.container.textContent).not.toContain('Group not found');
    expect(robotsContent()).toBe('index, follow');
    expect(canonicalCount()).toBe(1);
  });
});

describe('the extracted not-found views, rendered', () => {
  const inRouter = (node: ReactNode) => (
    <HelmetProvider><MemoryRouter>{node}</MemoryRouter></HelmetProvider>
  );
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const noop = () => {};

  it('point: not_found marks noindex and keeps its text', async () => {
    const v = render(inRouter(<PointLoadError error="not_found" id={UUID} isEmbed={false} fallback="/feed" onRetry={noop} />));
    await waitFor(() => expect(robotsContent()).toBe('noindex, nofollow'));
    expect(v.container.textContent).toContain('Point not found');
    expect(canonicalCount()).toBe(0);
  });

  it('point: network_error mounts nothing, shows Try Again, even though the database would say missing', async () => {
    const v = render(inRouter(<PointLoadError error="network_error" id={UUID} isEmbed={false} fallback="/feed" onRetry={noop} />));
    await settle();
    expect(robotsContent()).toBe('index, follow');
    expect(v.container.textContent).toContain('Failed to load point. Please check your connection.');
    expect(v.container.textContent).toContain('Try Again');
    expect(db.calls).toEqual([]);
  });

  it('point: not_found on a 500 is not noindex', async () => {
    db.mode = 'error';
    render(inRouter(<PointLoadError error="not_found" id={UUID} isEmbed={false} fallback="/feed" onRetry={noop} />));
    await settle();
    expect(robotsContent()).toBe('index, follow');
  });

  it('story: not_found, and a null story with no error, mark noindex', async () => {
    const v = render(inRouter(<StoryLoadError error="not_found" id={UUID} header={null} onRetry={noop} />));
    await waitFor(() => expect(robotsContent()).toBe('noindex, nofollow'));
    expect(v.container.textContent).toContain('Story not found');
    v.unmount();
    expect(robotsContent()).toBe('index, follow');
    render(inRouter(<StoryLoadError error={null} id={UUID} header={null} onRetry={noop} />));
    await waitFor(() => expect(robotsContent()).toBe('noindex, nofollow'));
  });

  it('story: network_error mounts nothing; a 500 under not_found is not noindex', async () => {
    const v = render(inRouter(<StoryLoadError error="network_error" id={UUID} header={null} onRetry={noop} />));
    await settle();
    expect(robotsContent()).toBe('index, follow');
    expect(v.container.textContent).toContain('Failed to load story. Please check your connection.');
    v.unmount();
    db.mode = 'error';
    render(inRouter(<StoryLoadError error="not_found" id={UUID} header={null} onRetry={noop} />));
    await settle();
    expect(robotsContent()).toBe('index, follow');
  });

  it('profile: a missing profile is noindex; a 500 is not', async () => {
    const v = render(inRouter(<ProfileNotFound id="nobody-here" />));
    await waitFor(() => expect(robotsContent()).toBe('noindex, nofollow'));
    expect(v.container.textContent).toContain('Profile Not Found');
    v.unmount();
    db.mode = 'error';
    render(inRouter(<ProfileNotFound id="nobody-here" />));
    await settle();
    expect(robotsContent()).toBe('index, follow');
  });
});

describe('a hidden event keeps noindex and has no canonical', () => {
  it('SEO with noIndex and a url leaves no canonical', () => {
    render(<HelmetProvider><SEO title="Private evening" url="/events/private-evening" noIndex /></HelmetProvider>);
    expect(robotsContent()).toBe('noindex, nofollow');
    expect(canonicalCount()).toBe(0);
  });

  it('EventDetail still renders that SEO for a hidden event', () => {
    expect(read('src/app/prototypes/events/components/EventDetail.tsx')).toContain(
      '{event.isHidden && <SEO title={event.title} url={`/events/${event.slug}`} noIndex />}',
    );
  });
});

describe('each page mounts MissingNoIndex in its "not found" branch only (source structure)', () => {
  const between = (src: string, from: string, to: string) => {
    const a = src.indexOf(from);
    const b = src.indexOf(to, a);
    expect(a, `missing: ${from}`).toBeGreaterThan(-1);
    expect(b, `missing: ${to}`).toBeGreaterThan(a);
    return src.slice(a, b);
  };
  const count = (src: string, needle: string) => src.split(needle).length - 1;

  it('event: in the !event view, not in the offline view', () => {
    const src = read('src/app/prototypes/events/components/EventDetail.tsx');
    expect(count(src, '<MissingNoIndex')).toBe(1);
    expect(between(src, 'if (!event) {', 'const eventDate')).toContain('<MissingNoIndex kind="event" id={slug} />');
    expect(between(src, 'if (!event && offlineMiss)', 'if (!event) {')).not.toContain('MissingNoIndex');
  });

  it('profile: the page renders ProfileNotFound for a missing profile, after its error view', () => {
    const src = read('src/app/pages/profile-page-v2.tsx');
    expect(count(src, '<ProfileNotFound id={id} />')).toBe(1);
    expect(src.slice(0, src.indexOf('<ProfileNotFound'))).toContain('if (!profile) return');
    expect(count(src, '<MissingNoIndex')).toBe(0);
  });

  it('point: the page renders PointLoadError after its offline branch, which stays in the page', () => {
    const src = read('src/app/pages/point-detail-page.tsx');
    expect(count(src, '<PointLoadError')).toBe(1);
    expect(between(src, "if (error === 'offline')", 'if (error || !point) {')).toContain('NeedsConnection');
    expect(count(src, '<MissingNoIndex')).toBe(0);
  });

  it('story: the page renders StoryLoadError after its offline and private branches, which stay in the page', () => {
    const src = read('src/app/pages/story-detail-page.tsx');
    expect(count(src, '<StoryLoadError')).toBe(1);
    expect(between(src, "if (error === 'offline')", 'if (error || !story) {')).toContain("error === 'private'");
    expect(count(src, '<MissingNoIndex')).toBe(0);
  });

  it('group: the not-found view passes noIndex={notFound}, and the load-error view has no noindex', () => {
    const src = read('src/app/pages/org-page.tsx');
    expect(between(src, 'if (notFound || !org) {', 'return (\n    <div className="min-h-screen">')).toContain('noIndex={notFound}');
    expect(between(src, 'if (loadError) {', 'if (notFound || !org) {')).not.toMatch(/noIndex|NoIndex/);
    expect(src).toContain('url={`/groups/${org.slug}`}');
  });

  it('the 404 page mounts NoIndex', () => {
    const src = read('src/app/pages/not-found-page.tsx');
    expect(between(src, 'export function NotFoundPage()', '</>')).toContain('<NoIndex />');
  });
});
