/**
 * P1932: a Back control on the compare page opened from a profile (or cold), and on the Terms of
 * Service, Privacy Policy and badge pages, all through FocusHeader / useGoBack (P1364).
 */
import type { ReactElement } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import * as auth from '@/auth';
import * as api from '@/app/data/api';
import * as compare from '@/app/data/compare-service';
import { badgeService } from '@/app/data/badge-service';
import { ComparePage } from '@/app/pages/compare-page';
import { TermsOfServicePage } from '@/app/pages/terms-of-service-page';
import { PrivacyPolicyPage } from '@/app/pages/privacy-policy-page';
import { BadgePage } from '@/app/pages/badge-page';

vi.mock('@/auth');
vi.mock('@/app/data/api', () => ({ getProfileBySlug: vi.fn(), getProfile: vi.fn() }));
vi.mock('@/app/data/badge-service', () => ({ badgeService: { getBadgePointsWithDetails: vi.fn() } }));
vi.mock('@/app/data/compare-service', () => ({
  getSharedTags: vi.fn(),
  getTagStatements: vi.fn(),
  getPositionsFor: vi.fn(),
  getAnsweredTags: vi.fn(),
}));

const OTHER = { id: 'other-1', slug: 'ben-tan', name: 'Ben Tan' };

function Where() {
  const { pathname } = useLocation();
  return <div data-testid="where">{pathname}</div>;
}

/** `from`: the page the person was on before, or none (a cold arrival, such as a shared link). */
function open(path: string, page: ReactElement, from?: string, state?: unknown, route = path) {
  const entries = [...(from ? [from] : []), state === undefined ? path : { pathname: path, state }];
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Routes>
          <Route path={route} element={page} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );
}

const back = () => screen.findByRole('button', { name: /go back/i });

describe('P1932: Back on the compare, terms, privacy and badge pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(auth.useAuth).mockReturnValue({
      user: { id: 'viewer-1', name: 'Viewer Person', hasPledged: false } as any,
      session: null, isLoading: false, sessionChecked: true, signOut: vi.fn(), refreshProfile: vi.fn(),
    } as any);
    vi.mocked(api.getProfileBySlug).mockResolvedValue(OTHER as any);
    vi.mocked(api.getProfile).mockResolvedValue(null as any);
    vi.mocked(compare.getSharedTags).mockResolvedValue([{ tag: 'ikigai1', count: 1 }]);
    vi.mocked(compare.getAnsweredTags).mockResolvedValue([]);
    vi.mocked(compare.getTagStatements).mockResolvedValue([]);
    vi.mocked(compare.getPositionsFor).mockResolvedValue(new Map());
    vi.mocked(badgeService.getBadgePointsWithDetails).mockResolvedValue([{
      id: 'bp-1', userId: OTHER.id, pointId: 'pt-1', storyId: null, verifiedBy: 'certifier-1', sessionId: null, roundId: null,
      position: 'agree', verifiedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z',
      pointStatement: 'A point', stGroup: 'st1', pointVersion: 1, storyContent: null,
    }]);
  });

  it('compare opened from a profile shows Back, and Back returns to that profile', async () => {
    open('/compare/ben-tan', <ComparePage />, '/p/ben-tan', undefined, '/compare/:slug');
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/p/ben-tan');
  });

  it('compare opened from another page returns there, not to the fallback', async () => {
    open('/compare/ben-tan', <ComparePage />, '/chats', undefined, '/compare/:slug');
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/chats');
  });

  it('compare that could not load still shows Back, to the person\'s profile', async () => {
    vi.mocked(compare.getSharedTags).mockRejectedValue(new Error('offline'));
    open('/compare/ben-tan', <ComparePage />, undefined, undefined, '/compare/:slug');
    expect(await screen.findByText(/could not load the comparison/i)).toBeInTheDocument();
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/p/ben-tan');
  });

  it('compare signed out, given a way back in navigation state, goes there', async () => {
    vi.mocked(auth.useAuth).mockReturnValue({
      user: null, session: null, isLoading: false, sessionChecked: true, signOut: vi.fn(), refreshProfile: vi.fn(),
    } as any);
    open('/compare/ben-tan', <ComparePage />, undefined, { backTo: '/events/x/meet' }, '/compare/:slug');
    expect(await screen.findByText(/sign in to compare/i)).toBeInTheDocument();
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/events/x/meet');
  });

  it('compare opened cold (a shared link) shows Back, which goes to the person\'s profile', async () => {
    open('/compare/ben-tan', <ComparePage />, undefined, undefined, '/compare/:slug');
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/p/ben-tan');
  });

  it('compare signed out (a shared link) still shows Back, to the person\'s profile', async () => {
    vi.mocked(auth.useAuth).mockReturnValue({
      user: null, session: null, isLoading: false, sessionChecked: true, signOut: vi.fn(), refreshProfile: vi.fn(),
    } as any);
    open('/compare/ben-tan', <ComparePage />, undefined, undefined, '/compare/:slug');
    expect(await screen.findByText(/sign in to compare/i)).toBeInTheDocument();
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/p/ben-tan');
  });

  it('compare for a person who does not exist still shows Back, to home', async () => {
    vi.mocked(api.getProfileBySlug).mockResolvedValue(null as any);
    open('/compare/nobody', <ComparePage />, undefined, undefined, '/compare/:slug');
    expect(await screen.findByText(/could not find that person/i)).toBeInTheDocument();
    fireEvent.click(await back());
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
  });

  it('compare given a way back in navigation state (no caller passes one today) goes there', async () => {
    open('/compare/ben-tan', <ComparePage />, undefined, { backTo: '/events/x/meet' }, '/compare/:slug');
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/events/x/meet');
  });

  it.each([
    ['Terms of Service', '/terms-of-service', <TermsOfServicePage key="t" />],
    ['Privacy Policy', '/privacy-policy', <PrivacyPolicyPage key="p" />],
  ])('%s shows Back, returning to the page it was opened from', async (_name, path, page) => {
    open(path, page, '/chats');
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/chats');
  });

  it('the badge page has the standard Back, returning to where the person came from', async () => {
    open('/p/ben-tan/badge', <BadgePage />, '/feed', undefined, '/p/:id/badge');
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/feed');
  });

  // Cold arrivals: a link opened in a new browser tab, or a shared link, has nothing behind it.
  it.each([
    ['Terms of Service', '/terms-of-service', <TermsOfServicePage key="t" />],
    ['Privacy Policy', '/privacy-policy', <PrivacyPolicyPage key="p" />],
  ])('%s opened cold: Back goes home', async (_name, path, page) => {
    open(path, page);
    fireEvent.click(await back());
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
  });

  it('the badge page of a person with no handle, opened cold: Back goes to their profile by id', async () => {
    vi.mocked(api.getProfileBySlug).mockResolvedValue(null as any);
    vi.mocked(api.getProfile).mockResolvedValue({ ...OTHER, slug: null } as any);
    open('/p/other-1/badge', <BadgePage />, undefined, undefined, '/p/:id/badge');
    const control = await back();
    // The badge's own address too: built from the missing handle it was /p//badge, a page that does not exist.
    await waitFor(() => expect(document.querySelector('link[rel="canonical"]')?.getAttribute('href')).toMatch(/\/p\/other-1\/badge$/));
    fireEvent.click(control);
    expect(await screen.findByTestId('where')).toHaveTextContent('/p/other-1');
  });

  it('the badge page of someone with no badge points yet still shows Back, returning where the person came from', async () => {
    vi.mocked(badgeService.getBadgePointsWithDetails).mockResolvedValue([]);
    open('/p/ben-tan/badge', <BadgePage />, '/feed', undefined, '/p/:id/badge');
    expect(await screen.findByText(/hasn't earned any badge points/i)).toBeInTheDocument();
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/feed');
  });

  it('the badge page of someone with no handle and no badge points: Back and View Profile both go to their profile by id', async () => {
    vi.mocked(badgeService.getBadgePointsWithDetails).mockResolvedValue([]);
    vi.mocked(api.getProfileBySlug).mockResolvedValue(null as any);
    vi.mocked(api.getProfile).mockResolvedValue({ ...OTHER, slug: '' } as any);
    open('/p/other-1/badge', <BadgePage />, undefined, undefined, '/p/:id/badge');
    expect(await screen.findByRole('link', { name: 'View Profile' })).toHaveAttribute('href', '/p/other-1');
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/p/other-1');
  });

  it('the badge page of a profile that does not exist still shows Back, home when opened cold', async () => {
    vi.mocked(api.getProfileBySlug).mockResolvedValue(null as any);
    open('/p/nobody/badge', <BadgePage />, undefined, undefined, '/p/:id/badge');
    expect(await screen.findByText(/doesn't exist or has been removed/i)).toBeInTheDocument();
    fireEvent.click(await back());
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
  });

  it('compare for a person who does not exist, given a way back, goes there', async () => {
    vi.mocked(api.getProfileBySlug).mockResolvedValue(null as any);
    open('/compare/nobody', <ComparePage />, undefined, { backTo: '/events/x/meet' }, '/compare/:slug');
    expect(await screen.findByText(/could not find that person/i)).toBeInTheDocument();
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/events/x/meet');
  });

  it('the badge page opened cold: Back goes to the person\'s profile', async () => {
    open('/p/ben-tan/badge', <BadgePage />, undefined, undefined, '/p/:id/badge');
    fireEvent.click(await back());
    expect(await screen.findByTestId('where')).toHaveTextContent('/p/ben-tan');
  });
});
