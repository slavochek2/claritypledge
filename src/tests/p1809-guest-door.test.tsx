/**
 * @file p1809-guest-door.test.tsx
 * @description P1809: the door of /m/:code for someone with no account (D7): the two doors, the name and tick, one account per
 * press and per retry, a held account with and without a profile, and a registered person unaffected.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
const sb = vi.hoisted(() => ({
  session: null as null | { user: { id: string; is_anonymous: boolean } },
  getSession: vi.fn(),
  signInAnonymously: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: sb.getSession, signInAnonymously: sb.signInAnonymously }, rpc: sb.rpc } }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: vi.fn() } }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => ({ start: vi.fn(() => Promise.resolve()) }) }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <div /> }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { enterAsGuest } from '@/app/data/guest-account';

const CODE = 'A'.repeat(22);
const host = { name: 'Ada Lovelace', avatarUrl: null, avatarColor: null, hasPledged: false };
const peek = (state: string) => ({ state, conversationId: null, host });
const WAITING = 'Please wait until a meeting host brings you into the call';
const refreshProfile = vi.fn();

function renderPage() {
  return render(
    <MemoryRouter initialEntries={[`/m/${CODE}`]}>
      <Routes>
        <Route path="/m/:code" element={<MeetingLinkPage />} />
        <Route path="*" element={<div data-testid="elsewhere" />} />
      </Routes>
    </MemoryRouter>,
  );
}

const toDoor2 = () => fireEvent.click(screen.getByRole('button', { name: 'Continue as guest' }));
const fill = (name: string, tick: boolean) => {
  fireEvent.change(screen.getByLabelText('Enter your name'), { target: { value: name } });
  if (tick) fireEvent.click(screen.getByRole('checkbox'));
};
const ask = () => fireEvent.click(screen.getByRole('button', { name: 'Ask to join' }));

beforeEach(() => {
  vi.clearAllMocks();
  sb.session = null;
  sb.getSession.mockImplementation(async () => ({ data: { session: sb.session } }));
  sb.signInAnonymously.mockImplementation(async () => {
    sb.session = { user: { id: 'held-1', is_anonymous: true } };
    return { data: {}, error: null };
  });
  sb.rpc.mockResolvedValue({ data: { id: 'held-1' }, error: null });
  svc.askToJoin.mockResolvedValue(peek('waiting'));
  svc.peekMeeting.mockResolvedValue(peek('can_ask'));
  auth.value = { user: null, session: null, isLoading: false, sessionChecked: true, refreshProfile };
  // The real provider reads the new profile into `user` here; the page then sees a signed-in held account.
  refreshProfile.mockImplementation(async () => {
    auth.value = { ...auth.value, session: sb.session, user: { id: 'held-1' } };
  });
});

describe('P1809 door', () => {
  it('door 1 offers Continue as guest, then the sign-in ways', () => {
    renderPage();
    expect(screen.getByText('Join the meeting')).toBeTruthy();
    expect(screen.getByText('Or sign in to join')).toBeTruthy();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Continue as guest', 'Sign in', 'Create an account']);
    expect(svc.peekMeeting).not.toHaveBeenCalled();
  });

  it('door 2: name field, the terms tick, Ask to join, and a way back to door 1', () => {
    renderPage();
    toDoor2();
    expect(screen.getByText('Enter your name to join')).toBeTruthy();
    const field = screen.getByLabelText('Enter your name') as HTMLInputElement;
    expect(field.maxLength).toBe(60);
    expect(screen.getByRole('checkbox')).toBeTruthy();
    expect(screen.getByText(/I accept the/)).toBeTruthy();
    expect(screen.queryByText(/We'll create an account/)).toBeNull();
    fireEvent.click(screen.getByTestId('door-back'));
    expect(screen.getByText('Join the meeting')).toBeTruthy();
  });

  it('a blank (spaces only) name is refused in place, before any account exists', () => {
    renderPage();
    toDoor2();
    fill('   ', true);
    ask();
    expect(screen.getByTestId('door-error').textContent).toBe('Enter your name to join.');
    expect(sb.signInAnonymously).not.toHaveBeenCalled();
  });

  it('a name without the tick is refused in place, before any account exists', () => {
    renderPage();
    toDoor2();
    fill('Ana', false);
    ask();
    expect(screen.getByTestId('door-error').textContent).toMatch(/Terms of Service and Privacy Policy/);
    expect(sb.signInAnonymously).not.toHaveBeenCalled();
    expect(svc.askToJoin).not.toHaveBeenCalled();
  });

  it('one press: one anonymous sign-in, guest_enter with the trimmed name and current terms, the profile read, the ask, the waiting screen', async () => {
    renderPage();
    toDoor2();
    fill('  Ana  ', true);
    ask();
    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect(sb.signInAnonymously).toHaveBeenCalledTimes(1);
    expect(sb.rpc).toHaveBeenCalledWith('guest_enter', { p_name: 'Ana', p_terms_version: CURRENT_TERMS_VERSION });
    expect(refreshProfile).toHaveBeenCalledTimes(1);
    expect(svc.askToJoin).toHaveBeenCalledWith(CODE);
    // The order: account, profile, profile read, ask.
    expect(sb.signInAnonymously.mock.invocationCallOrder[0] ?? 0).toBeLessThan(sb.rpc.mock.invocationCallOrder[0] ?? 0);
    expect(sb.rpc.mock.invocationCallOrder[0] ?? 0).toBeLessThan(refreshProfile.mock.invocationCallOrder[0] ?? 0);
    expect(refreshProfile.mock.invocationCallOrder[0] ?? 0).toBeLessThan(svc.askToJoin.mock.invocationCallOrder[0] ?? 0);
  });

  it('a double press makes ONE account', async () => {
    let release: () => void = () => undefined;
    sb.signInAnonymously.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => {
            sb.session = { user: { id: 'held-1', is_anonymous: true } };
            resolve({ data: {}, error: null });
          };
        }),
    );
    renderPage();
    toDoor2();
    fill('Ana', true);
    ask();
    ask();
    ask();
    await waitFor(() => expect(sb.signInAnonymously).toHaveBeenCalled());
    await act(async () => release());
    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect(sb.signInAnonymously).toHaveBeenCalledTimes(1);
    expect(sb.rpc.mock.calls.filter((c) => c[0] === 'guest_enter')).toHaveLength(1);
    expect(svc.askToJoin).toHaveBeenCalledTimes(1);
  });

  it('a retry after guest_enter failed reuses the held session: no second account', async () => {
    sb.rpc.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'bad name' } });
    renderPage();
    toDoor2();
    fill('Ana', true);
    ask();
    expect((await screen.findByTestId('door-error')).textContent).toMatch(/couldn't reach the meeting/i);
    ask();
    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect(sb.signInAnonymously).toHaveBeenCalledTimes(1);
    expect(sb.rpc.mock.calls.filter((c) => c[0] === 'guest_enter')).toHaveLength(2);
  });

  it('a retry after the ask failed reuses the held account: the page shows its normal Ask to join, no second account', async () => {
    svc.askToJoin.mockRejectedValueOnce(new Error('network'));
    renderPage();
    toDoor2();
    fill('Ana', true);
    ask();
    // The account and profile exist, so the page reads the meeting again and offers the ordinary ask.
    await screen.findByText('Ada Lovelace invited you to a meeting');
    expect(screen.queryByText('Enter your name to join')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ask to join' }));
    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect(sb.signInAnonymously).toHaveBeenCalledTimes(1);
    expect(sb.rpc.mock.calls.filter((c) => c[0] === 'guest_enter')).toHaveLength(1);
  });

  it('a held session with no profile yet shows door 2 (never a skeleton, never the signed-in page), with no way back', () => {
    sb.session = { user: { id: 'held-1', is_anonymous: true } };
    auth.value = { ...auth.value, session: sb.session, user: null };
    renderPage();
    expect(screen.getByText('Enter your name to join')).toBeTruthy();
    expect(screen.queryByTestId('door-back')).toBeNull();
    expect(screen.queryByTestId('meeting-link-loading')).toBeNull();
    expect(svc.peekMeeting).not.toHaveBeenCalled();
  });

  it('a held account that already has a profile skips the door', async () => {
    auth.value = { ...auth.value, session: { user: { id: 'held-1', is_anonymous: true } }, user: { id: 'held-1' } };
    renderPage();
    expect(await screen.findByText('Ada Lovelace invited you to a meeting')).toBeTruthy();
    expect(screen.queryByText('Enter your name to join')).toBeNull();
  });

  it('a registered signed-in person sees today\'s page, with no door', async () => {
    auth.value = { ...auth.value, session: { user: { id: 'u1', is_anonymous: false } }, user: { id: 'u1' } };
    renderPage();
    expect(await screen.findByRole('button', { name: 'Ask to join' })).toBeTruthy();
    expect(screen.queryByText('Continue as guest')).toBeNull();
    expect(sb.signInAnonymously).not.toHaveBeenCalled();
  });

  it('never makes a held account over a registered session', async () => {
    sb.session = { user: { id: 'u1', is_anonymous: false } };
    await expect(enterAsGuest('Ana')).rejects.toThrow();
    expect(sb.signInAnonymously).not.toHaveBeenCalled();
  });
});
