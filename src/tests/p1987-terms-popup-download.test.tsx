/**
 * P1987: the terms popup and the notice download only when one is due. P1917 had rejected this because a failed
 * download could skip the consent question. Here a failed download leaves the app standing, counts nothing as shown or
 * accepted, and is tried again; and the installed app keeps both files, for the launch after a deploy.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FRAME_PART_MODULES } from '@/pwa/workbox-config';

const { loadDialog, loadNotice, track, record, needs, state } = vi.hoisted(() => ({
  loadDialog: vi.fn(), loadNotice: vi.fn(), track: vi.fn(), record: vi.fn(), needs: vi.fn(),
  state: { requiresConsent: true, auth: { user: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }, isLoading: false, signOut: () => {} } },
}));

vi.mock('@/app/data/load-on-demand', async (original) => ({
  ...(await original<typeof import('@/app/data/load-on-demand')>()),
  loadTermsDialogModule: loadDialog,
  loadTermsNoticeModule: loadNotice,
}));
vi.mock('@/app/data/terms-accepted', () => ({ getAcceptedTermsVersion: async () => 'v1.5' }));
vi.mock('@/app/data/api', () => ({ needsTermsAcceptance: needs, recordTermsAcceptance: record }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => state.auth }));
vi.mock('@/app/content/terms-changes', () => ({
  TERMS_CHANGES: new Proxy({}, { get: () => ({ requiresConsent: state.requiresConsent, kind: 'feature', title: 't', headline: 'h', highlights: ['x'] }) }),
}));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));

const CASES = [
  { mode: 'block', requiresConsent: true, load: loadDialog, real: () => import('@/app/components/live-meeting/terms-update-dialog'), find: () => screen.queryByRole('dialog') },
  { mode: 'notice', requiresConsent: false, load: loadNotice, real: () => import('@/app/components/legal/terms-notice-banner'), find: () => screen.queryByRole('region', { name: 'Terms update' }) },
] as const;

async function open() {
  vi.resetModules(); // a part that loaded once is remembered for the tab; each case starts as a new tab
  const { TermsAcceptanceGate } = await import('@/app/components/auth/terms-acceptance-gate');
  render(<MemoryRouter initialEntries={['/feed']}><TermsAcceptanceGate><div>The page</div></TermsAcceptanceGate></MemoryRouter>);
}

describe.each(CASES)('P1987: the $mode screen downloads when it is due', ({ mode, requiresConsent, load, real, find }) => {
  beforeEach(() => {
    vi.clearAllMocks();
    needs.mockResolvedValue(true);
    state.requiresConsent = requiresConsent;
  });

  it('a failed download leaves the page standing and counts nothing; the question comes when the connection is back', async () => {
    load.mockRejectedValueOnce(new Error('Failed to fetch dynamically imported module')).mockImplementation(real);
    await open();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.getByText('The page')).toBeInTheDocument();
    expect(find()).toBeNull();
    expect(track).not.toHaveBeenCalled();
    act(() => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(find()).not.toBeNull());
    expect(track.mock.calls).toEqual([['tos_gate_shown', expect.objectContaining({ mode })]]);
    expect(record).not.toHaveBeenCalled();
  });

  it('answered on another device while the download is still running: it does not open', async () => {
    let finish: () => void = () => {};
    load.mockImplementation(() => new Promise((resolve) => { finish = () => void real().then(resolve as never); }));
    await open();
    await waitFor(() => expect(load).toHaveBeenCalled());
    needs.mockResolvedValue(false);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await act(async () => { finish(); await real(); });
    expect(find()).toBeNull();
    expect(track).not.toHaveBeenCalled();
  });

  it('somebody who is up to date downloads neither screen', async () => {
    needs.mockResolvedValue(false);
    await open();
    await waitFor(() => expect(needs).toHaveBeenCalled());
    await act(async () => {});
    expect(loadDialog).not.toHaveBeenCalled();
    expect(loadNotice).not.toHaveBeenCalled();
  });
});

it('P1987: the installed app keeps both screens, so its launch after a deploy can still ask', () => {
  expect(FRAME_PART_MODULES).toEqual(expect.arrayContaining([
    'src/app/components/live-meeting/terms-update-dialog.tsx', 'src/app/components/legal/terms-notice-banner.tsx',
  ]));
});
