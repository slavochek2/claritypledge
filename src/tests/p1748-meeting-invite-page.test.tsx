/**
 * @file p1748-meeting-invite-page.test.tsx
 * @description P1748: /auth/meeting-invite, every state; the press (not the open) redeems.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const svc = vi.hoisted(() => ({ peekInvite: vi.fn(), redeemInvite: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
const analyticsMock = vi.hoisted(() => ({ stopSessionRecording: vi.fn() }));
vi.mock('@/lib/mixpanel', () => ({ analytics: analyticsMock }));

import { MeetingInvitePage } from '@/auth/MeetingInvitePage';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';

const host = { name: 'Ada Lovelace', avatarUrl: null, avatarColor: null, hasPledged: false };
const ok = (hasAccount: boolean) => ({ state: 'ok', to: null, email: 'a@b.c', hasAccount, host });
const assign = vi.fn();

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}
function renderAt(search = '?ticket=T1') {
  window.history.replaceState({}, '', `/auth/meeting-invite${search}`);
  return render(
    <MemoryRouter initialEntries={[`/auth/meeting-invite${search}`]}>
      <Routes>
        <Route path="/auth/meeting-invite" element={<MeetingInvitePage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign, search: '?ticket=T1' } });
});

describe('MeetingInvitePage', () => {
  it('no ticket: incomplete link with one primary Sign in', () => {
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, assign, search: '' } });
    renderAt('');
    expect(screen.getByText('This link is incomplete')).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(svc.peekInvite).not.toHaveBeenCalled();
  });

  it('opening only peeks; it never redeems', async () => {
    svc.peekInvite.mockResolvedValue(ok(true));
    renderAt();
    await screen.findByText('Ada Lovelace invited you to a meeting');
    expect(svc.redeemInvite).not.toHaveBeenCalled();
  });

  it('with an account: no name field, one primary Join, the consent line; Join redeems with a null name', async () => {
    svc.peekInvite.mockResolvedValue(ok(true));
    svc.redeemInvite.mockResolvedValue('/auth/verify?token_hash=abc');
    renderAt();
    await screen.findByText('Ada Lovelace invited you to a meeting');
    expect(screen.queryByLabelText('Your name')).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(document.body.textContent).toContain('By joining, you agree to our Terms & Privacy.');
    fireEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/auth/verify');
    expect(svc.redeemInvite).toHaveBeenCalledWith('T1', CURRENT_TERMS_VERSION, null);
  });

  it('without an account: Join is live (P955); pressed with no name it asks for one, then sends the trimmed name', async () => {
    svc.peekInvite.mockResolvedValue(ok(false));
    svc.redeemInvite.mockResolvedValue('/auth/verify?token_hash=abc');
    renderAt();
    const join = await screen.findByRole('button', { name: 'Join' });
    expect((join as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(join);
    expect(await screen.findByText('Please enter your name.')).toBeTruthy();
    expect(svc.redeemInvite).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  Grace  ' } });
    expect(screen.queryByText('Please enter your name.')).toBeNull();
    fireEvent.click(join);
    await waitFor(() => expect(svc.redeemInvite).toHaveBeenCalledWith('T1', CURRENT_TERMS_VERSION, 'Grace'));
  });

  it('a failed press shows an error and does not navigate', async () => {
    svc.peekInvite.mockResolvedValue(ok(true));
    svc.redeemInvite.mockResolvedValue(null);
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Join' }));
    expect(await screen.findByTestId('meeting-invite-error')).toBeTruthy();
    expect(screen.queryByTestId('where')).toBeNull();
  });

  it('an off-site destination is refused', async () => {
    svc.peekInvite.mockResolvedValue(ok(true));
    svc.redeemInvite.mockResolvedValue('//evil.com');
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Join' }));
    await screen.findByTestId('meeting-invite-error');
    expect(screen.queryByTestId('where')).toBeNull();
  });

  it.each([
    ['used', 'already been used'],
    ['expired', 'expired'],
    ['restricted', 'usual way'],
    ['gone', 'Sign in to continue.'],
  ])('%s: a reason line and one primary Sign in to the server\'s destination', async (state, text) => {
    svc.peekInvite.mockResolvedValue({ state, to: '/m/abc', email: null, hasAccount: true, host: null });
    renderAt();
    expect((await screen.findByTestId('meeting-invite-reason')).textContent).toContain(text);
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/m/abc');
  });

  it('stops session recording on mount', async () => {
    svc.peekInvite.mockResolvedValue(ok(true));
    renderAt();
    await screen.findByTestId('meeting-invite-page');
    expect(analyticsMock.stopSessionRecording).toHaveBeenCalled();
  });

  it('a failed peek offers one primary Try again', async () => {
    svc.peekInvite.mockRejectedValue(new Error('x'));
    renderAt();
    expect(await screen.findByText("We couldn't reach the server")).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
