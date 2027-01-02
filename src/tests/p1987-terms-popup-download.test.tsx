/**
 * P1987: the terms popup downloads only when it is due. P1917 had rejected this because a failed download could skip
 * the consent question: here it must leave the app standing, report the failure, count nothing as shown and nothing as
 * accepted, so the next load asks again.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const { loadDialog, report, track, record, user } = vi.hoisted(() => ({
  loadDialog: vi.fn(), report: vi.fn(), track: vi.fn(), record: vi.fn(),
  user: { id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' },
}));

vi.mock('@/app/data/load-on-demand', async (original) => ({
  ...(await original<typeof import('@/app/data/load-on-demand')>()),
  loadTermsDialogModule: loadDialog,
}));
vi.mock('@/app/data/terms-accepted', () => ({ getAcceptedTermsVersion: async () => 'v1.5' }));
vi.mock('@/app/data/api', () => ({ needsTermsAcceptance: async () => true, recordTermsAcceptance: record }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => ({ user, isLoading: false, signOut: vi.fn() }) }));
vi.mock('@/app/content/terms-changes', () => ({
  TERMS_CHANGES: new Proxy({}, { get: () => ({ requiresConsent: true, headline: 'h', highlights: ['x'] }) }),
}));
vi.mock('@/lib/report-unless-blip', () => ({ reportUnlessBlip: report }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));

import { TermsAcceptanceGate } from '@/app/components/auth/terms-acceptance-gate';

const open = () => render(<MemoryRouter initialEntries={['/feed']}><TermsAcceptanceGate><div>The page</div></TermsAcceptanceGate></MemoryRouter>);

describe('P1987: the terms popup downloads when it is due', () => {
  beforeEach(() => vi.clearAllMocks());

  it('a failed download leaves the page standing, is reported, and is neither shown nor accepted', async () => {
    const failed = new Error('Failed to fetch dynamically imported module');
    loadDialog.mockRejectedValue(failed);
    open();
    await waitFor(() => expect(report).toHaveBeenCalledWith(failed, expect.anything()));
    expect(screen.getByText('The page')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(track).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('control: the same person is asked when the download works', async () => {
    loadDialog.mockImplementation(() => import('@/app/components/live-meeting/terms-update-dialog'));
    open();
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(track).toHaveBeenCalledWith('tos_gate_shown', expect.objectContaining({ mode: 'block' }));
    expect(report).not.toHaveBeenCalled();
  });
});
