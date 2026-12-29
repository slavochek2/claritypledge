/**
 * P1946: the page behind the button of a "call me back" email. The look spends nothing, a press signs in and says what the next page
 * is to do, and somebody already signed in as that person goes straight there. The shared parts are tested through the event
 * button (P1380).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke } } }));
const auth = vi.hoisted(() => ({ session: null as { user: { id: string } } | null, sessionChecked: true }));
vi.mock('@/auth/useAuth', () => ({ useAuth: () => auth }));
const ios = vi.hoisted(() => ({ value: false }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => ios.value }));

import CallLinkPage from '@/auth/CallLinkPage';
import { loginReasonText } from '@/auth/event-link-path';
import { forgetPress, pressFor } from '@/lib/call-back-press';
import { safeRedirectOrNull } from '@/auth/redirect-allowlist';

const TICKET = 'A'.repeat(43);
const PAGE = '/chats/c/conversation-1/call';
const LOGIN = '/login?redirect=%2Fchats%2Fc%2Fconversation-1%2Fcall';
const ANNA = { mode: 'continue', page: PAGE, profileId: 'anna', name: 'Anna Lee', avatarUrl: null, avatarColor: '#3B82F6', askerName: 'Olga Out' };
const USED = { mode: 'login', to: LOGIN, page: PAGE, profileId: 'anna', reason: 'used' };

let landed = '';
function Spy() {
  const l = useLocation();
  landed = l.pathname + l.search;
  return <p>landed</p>;
}
function open() {
  window.history.replaceState(null, '', `/auth/call-link?ticket=${TICKET}`);
  const tree = () => (
    <MemoryRouter initialEntries={['/auth/call-link']}>
      <Routes>
        <Route path="/auth/call-link" element={<CallLinkPage />} />
        <Route path="*" element={<Spy />} />
      </Routes>
    </MemoryRouter>
  );
  const view = render(tree());
  return () => view.rerender(tree());
}

beforeEach(() => {
  invoke.mockReset();
  landed = '';
  auth.session = null;
  auth.sessionChecked = true;
  ios.value = false;
  forgetPress();
});

describe('CallLinkPage', () => {
  it.each([['Call now', 'call'], ['Open the chat', 'chat']])('shows who asked and whose account it is; "%s" signs in and is passed on to the page behind', async (label, press) => {
    invoke.mockResolvedValueOnce({ data: ANNA, error: null }).mockResolvedValueOnce({ data: { mode: 'continue', to: '/auth/verify?token_hash=x' }, error: null });
    open();
    const button = await screen.findByRole('button', { name: label });
    expect(screen.getByRole('heading').textContent).toBe('Olga Out invites you to call them back');
    expect(screen.getByTestId('call-link-as').textContent).toBe('This signs you in as Anna Lee.');
    expect(invoke.mock.calls).toEqual([['call-request-link', { body: { t: TICKET, peek: true } }]]);
    expect(pressFor(PAGE)).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(landed).toBe('/auth/verify?token_hash=x'));
    expect(invoke).toHaveBeenLastCalledWith('call-request-link', { body: { t: TICKET } });
    expect(pressFor(PAGE)).toBe(press);
  });

  it('on an iPhone, where no call can be made, the one button opens the chat', async () => {
    ios.value = true;
    invoke.mockResolvedValue({ data: ANNA, error: null });
    open();
    expect(await screen.findByRole('button', { name: 'Open the chat' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Call now' })).toBeNull();
    expect(screen.getByText("Calls aren't available on iPhone yet. Write back instead.")).toBeTruthy();
  });

  it('a press the server does not answer signs nobody in, says so, and can be tried again', async () => {
    invoke.mockResolvedValueOnce({ data: ANNA, error: null }).mockResolvedValueOnce({ data: null, error: new Error('unreachable') });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Call now' }));
    expect((await screen.findByRole('alert')).textContent).toBe("We couldn't reach the server. Check your connection and try again.");
    expect((screen.getByRole('button', { name: 'Call now' }) as HTMLButtonElement).disabled).toBe(false);
    expect(pressFor(PAGE)).toBeNull();
    expect(landed).toBe('');
  });

  it.each([['a fresh button', ANNA], ['a used one', USED]])('signed in as that person: %s opens the call page at once and is not used up', async (_name, answer) => {
    auth.session = { user: { id: 'anna' } };
    invoke.mockResolvedValue({ data: answer, error: null });
    open();
    await waitFor(() => expect(landed).toBe(PAGE));
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('signed in as somebody else: offers to call as the person the email was for', async () => {
    auth.session = { user: { id: 'ben' } };
    invoke.mockResolvedValue({ data: ANNA, error: null });
    open();
    expect(await screen.findByRole('button', { name: 'Call now' })).toBeTruthy();
    expect(landed).toBe('');
  });

  it('waits to know who is signed in before it offers anything', async () => {
    auth.sessionChecked = false;
    invoke.mockResolvedValue({ data: ANNA, error: null });
    const again = open();
    await waitFor(() => expect(invoke).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByRole('button')).toBeNull();
    auth.sessionChecked = true;
    again();
    expect(await screen.findByRole('button', { name: 'Call now' })).toBeTruthy();
  });

  it('a used button, signed out: says so and signs in to the same page', async () => {
    invoke.mockResolvedValue({ data: USED, error: null });
    open();
    expect((await screen.findByTestId('call-link-reason')).textContent).toBe(loginReasonText('used'));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(landed).toBe(LOGIN);
  });

  it('"Not you? Sign in" leads through the login to the same page', async () => {
    invoke.mockResolvedValue({ data: ANNA, error: null });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Not you? Sign in' }));
    expect(landed).toBe(LOGIN);
  });

  it('when the server cannot be reached there is still the normal login', async () => {
    invoke.mockResolvedValue({ data: null, error: new Error('unreachable') });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(landed).toBe('/login?redirect=%2Fchats');
  });

  it('the login and the sign-in link keep the way back to the call page', () => {
    const page = '/chats/c/11111111-1111-4111-8111-111111111111/call';
    expect(safeRedirectOrNull(page)).toBe(page);
  });

  it('a button that stopped working since the page was opened says why instead of dropping people on the login', async () => {
    invoke.mockResolvedValueOnce({ data: ANNA, error: null }).mockResolvedValueOnce({ data: { ...USED, reason: 'gone' }, error: null });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Call now' }));
    expect((await screen.findByTestId('call-link-reason')).textContent).toBe('This invitation is no longer open. Sign in to see the chat.');
    expect(landed).toBe('');
    expect(pressFor(PAGE)).toBeNull();
  });

  it('never follows an address outside the app', async () => {
    auth.session = { user: { id: 'anna' } };
    invoke.mockResolvedValue({ data: { ...ANNA, page: 'https://elsewhere.example/' }, error: null });
    open();
    expect(await screen.findByRole('button', { name: 'Call now' })).toBeTruthy();
    expect(landed).toBe('');
  });
});
