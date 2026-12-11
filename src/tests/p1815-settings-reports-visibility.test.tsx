// @vitest-environment jsdom
/**
 * P1815 UAT: "Your reports" shows only to someone who has filed a report. A failed check
 * still shows it, so the section's own retry stays reachable.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// A plain function, not vi.fn: vitest's mock bookkeeping re-chains a rejected promise and reports it unhandled.
const { reports, authValue } = vi.hoisted(() => ({
  reports: { impl: (): Promise<unknown[]> => Promise.resolve([]), calls: 0 },
  authValue: {
    user: { id: 'user-id-1234', slug: 'test-user', name: 'Test User', hasPledged: false },
    session: { user: { id: 'user-id-1234' } },
    isLoading: false,
    refreshProfile: () => Promise.resolve(),
    signOut: () => Promise.resolve(),
  },
}));
vi.mock('@/app/data/reports', () => ({ getMyReports: () => reports.impl() }));
vi.mock('@/auth', () => ({ useAuth: () => authValue }));
vi.mock('@/app/components/settings/emails-section', () => ({ EmailsSection: () => <div>emails</div> }));
vi.mock('@/app/components/report/your-reports-section', () => ({
  YourReportsSection: () => <div data-testid="your-reports">Your reports</div>,
}));
vi.mock('@/app/components/profile/profile-photo-field', () => ({ ProfilePhotoField: () => null }));
vi.mock('@/app/data/api', () => ({ updateProfile: vi.fn(), setMyPledge: vi.fn(), eraseMyAccount: vi.fn() }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { SettingsPage } from '@/app/pages/settings-page';

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/settings']}>
      <SettingsPage />
    </MemoryRouter>,
  );

describe('P1815 — Your reports in Settings', () => {
  const setReports = (impl: () => Promise<unknown[]>) => {
    reports.calls = 0;
    reports.impl = () => {
      reports.calls += 1;
      return impl();
    };
  };


  it('is hidden when the person has filed no reports', async () => {
    setReports(() => Promise.resolve([]));
    renderPage();
    await waitFor(() => expect(reports.calls).toBe(1));
    await screen.findByText('emails');
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId('your-reports')).toBeNull();
  });

  it('shows when the person has filed a report', async () => {
    setReports(() => Promise.resolve([{ id: 'r1' }]));
    renderPage();
    expect(await screen.findByTestId('your-reports')).toBeTruthy();
  });

  it('shows when the check fails, so its own retry is reachable', async () => {
    setReports(() => Promise.reject(new Error('offline')));
    renderPage();
    expect(await screen.findByTestId('your-reports')).toBeTruthy();
  });

  it('makes no reports read while the tab is hidden, then one once it is shown', async () => {
    setReports(() => Promise.resolve([{ id: 'r1' }]));
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    renderPage();
    await screen.findByText('emails');
    expect(reports.calls).toBe(0);
    state.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findByTestId('your-reports')).toBeTruthy();
    expect(reports.calls).toBe(1);
    state.mockRestore();
  });
});
