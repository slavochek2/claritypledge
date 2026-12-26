/**
 * @file p1809-held-sign-up.test.tsx
 * @description P1809 D3: "Sign up" from a held account ADDS a login to the same account (linkIdentity, updateUser) and never goes
 * through signInWithOtp / signUp / signInWithOAuth; a taken login offers a normal "Sign in"; the after-call screen and the host's
 * guest label.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const sb = vi.hoisted(() => ({
  linkIdentity: vi.fn(),
  updateUser: vi.fn(),
  signInWithOtp: vi.fn(),
  signUp: vi.fn(),
  signInWithOAuth: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { linkIdentity: sb.linkIdentity, updateUser: sb.updateUser, signInWithOtp: sb.signInWithOtp, signUp: sb.signUp, signInWithOAuth: sb.signInWithOAuth }, rpc: sb.rpc },
}));

const leaveForGoogle = vi.hoisted(() => vi.fn());
vi.mock('@/lib/google-return', () => ({ leaveForGoogle }));

import { HeldSignUpPanel } from '@/app/components/guest/HeldSignUpPanel';
import { AfterLeaveActions } from '@/app/components/calls/AfterLeaveActions';
import { CallPeoplePanel } from '@/app/components/calls/CallPeoplePanel';
import { getWaiting, getGuestIds } from '@/app/data/meeting-service';
import { wantsToJoinText } from '@/app/pages/chat/meeting/meeting-copy';
import { forgetGuestCode, rememberGuestCode } from '@/app/data/guest-scope';

const signOut = vi.fn(() => Promise.resolve());
const held = { user: { id: 'h', is_anonymous: true } };

function Where() {
  const l = useLocation();
  return <div data-testid="where">{l.pathname + l.search}</div>;
}
function renderPanel(returnTo = '/chats/c/conv-1') {
  return render(
    <MemoryRouter initialEntries={['/x']}>
      <Routes>
        <Route path="/x" element={<HeldSignUpPanel returnTo={returnTo} />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}
const noSecondAccount = () => {
  expect(sb.signInWithOtp).not.toHaveBeenCalled();
  expect(sb.signUp).not.toHaveBeenCalled();
  expect(sb.signInWithOAuth).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.clearAllMocks();
  forgetGuestCode();
  auth.value = { session: held, user: { id: 'h' }, signOut };
  sb.linkIdentity.mockResolvedValue({ data: { url: 'https://auth.example/link' }, error: null });
  sb.updateUser.mockResolvedValue({ data: {}, error: null });
});

describe('Sign up from a held account', () => {
  it('Google links the identity to the same account, back through the sign-up callback to the meeting chat', async () => {
    renderPanel('/chats/c/conv-1');
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    fireEvent.click(screen.getByTestId('held-sign-up-google'));
    await waitFor(() => expect(sb.linkIdentity).toHaveBeenCalledTimes(1));
    const arg = sb.linkIdentity.mock.calls[0]![0];
    expect(arg.provider).toBe('google');
    const url = new URL(arg.options.redirectTo);
    expect(url.pathname).toBe('/auth/callback');
    expect(url.searchParams.get('source')).toBe('signup');
    expect(url.searchParams.get('redirect')).toBe('/chats/c/conv-1');
    // P1913: our code opens Google itself, so the page must really leave, with no error shown.
    await waitFor(() => expect(leaveForGoogle).toHaveBeenCalledWith('https://auth.example/link'));
    expect(screen.queryByTestId('held-sign-up-error')).toBeNull();
    noSecondAccount();
  });

  it('email adds the address to the same account with an emailed link, not a new sign-in', async () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    fireEvent.change(screen.getByTestId('held-sign-up-email'), { target: { value: ' ana@example.com ' } });
    fireEvent.click(screen.getByTestId('held-sign-up-send'));
    await waitFor(() => expect(sb.updateUser).toHaveBeenCalledTimes(1));
    expect(sb.updateUser.mock.calls[0]![0]).toEqual({ email: 'ana@example.com' });
    expect(new URL(sb.updateUser.mock.calls[0]![1].emailRedirectTo).searchParams.get('source')).toBe('signup');
    expect(await screen.findByTestId('held-sign-up-sent')).toBeTruthy();
    noSecondAccount();
  });

  it('an email that is not an address is refused in place, with no call', () => {
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    fireEvent.change(screen.getByTestId('held-sign-up-email'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByTestId('held-sign-up-send'));
    expect(screen.getByTestId('held-sign-up-error')).toBeTruthy();
    expect(sb.updateUser).not.toHaveBeenCalled();
  });

  it('a Google identity that belongs to another account offers a normal Sign in', async () => {
    sb.linkIdentity.mockResolvedValue({ data: null, error: { code: 'identity_already_exists', message: 'Identity is already linked' } });
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    fireEvent.click(screen.getByTestId('held-sign-up-google'));
    expect(await screen.findByTestId('held-sign-up-taken')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    noSecondAccount();
  });

  it('Google was taken and then the email too: the message names the email, so the press visibly did something', async () => {
    sb.linkIdentity.mockResolvedValue({ data: null, error: { code: 'identity_already_exists', message: 'x' } });
    sb.updateUser.mockResolvedValue({ data: null, error: { code: 'email_exists', message: 'x' } });
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    fireEvent.click(screen.getByTestId('held-sign-up-google'));
    const before = (await screen.findByTestId('held-sign-up-taken')).textContent;
    expect(before).toContain('That login');
    fireEvent.change(screen.getByTestId('held-sign-up-email'), { target: { value: 'ana@example.com' } });
    fireEvent.click(screen.getByTestId('held-sign-up-send'));
    await waitFor(() => expect(screen.getByTestId('held-sign-up-taken').textContent).toContain('ana@example.com'));
  });

  it('an email that belongs to another account offers a normal Sign in', async () => {
    sb.updateUser.mockResolvedValue({ data: null, error: { code: 'email_exists', message: 'A user with this email address has already been registered' } });
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    fireEvent.change(screen.getByTestId('held-sign-up-email'), { target: { value: 'ana@example.com' } });
    fireEvent.click(screen.getByTestId('held-sign-up-send'));
    expect(await screen.findByTestId('held-sign-up-taken')).toBeTruthy();
  });

  it('Sign in is a normal sign-in: the held session ends locally, /login opens, and it returns to the meeting link', async () => {
    rememberGuestCode('CODE22CODE22CODE22CODE2');
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    fireEvent.click(screen.getByTestId('held-sign-in'));
    expect((await screen.findByTestId('where')).textContent).toBe('/login?redirect=%2Fm%2FCODE22CODE22CODE22CODE2');
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' });
    noSecondAccount();
  });
});

describe('After the call', () => {
  const ctx = (held = true): never => ({ held, left: { ended: false }, rejoin: vi.fn(), closeLeft: vi.fn() }) as never;
  const model = { mode: 'left', conversationId: 'conv-1', chat: { kind: 'circle' } } as never;

  // Changed (founder, 2026-12-15): for a guest the call is the meeting. Leaving it leaves the meeting chat, there is no way
  // back to the chat, and Rejoin asks the host again through the meeting link.
  it('a guest who leaves is out of the meeting: no Back to chat, Rejoin goes to the meeting link, Sign up offered', async () => {
    rememberGuestCode('CODE22CODE22CODE22CODE2');
    sb.rpc.mockResolvedValue({ data: null, error: null });
    render(
      <MemoryRouter initialEntries={['/chats/c/conv-1']}>
        <Routes>
          <Route path="*" element={<><AfterLeaveActions ctx={ctx()} model={model} goToChat={vi.fn()} /><Where /></>} />
        </Routes>
      </MemoryRouter>,
    );
    await waitFor(() => expect(sb.rpc).toHaveBeenCalledWith('circle_leave', { p_conversation: 'conv-1' }));
    expect(screen.queryByTestId('call-left-back')).toBeNull();
    expect(screen.getByText('Host your own meetings')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign up' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Rejoin' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/m/CODE22CODE22CODE22CODE2'));
  });

  // Changed (founder, 2026-12-15): the offer is "Host your own meetings", so it lands where a meeting is started, whatever the link.
  it('signing up from there lands on Chats, not on the meeting that is over', async () => {
    rememberGuestCode('CODE22CODE22CODE22CODE2');
    sb.rpc.mockResolvedValue({ data: null, error: null });
    render(<MemoryRouter><AfterLeaveActions ctx={ctx()} model={model} goToChat={vi.fn()} /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Sign up' }));
    fireEvent.click(screen.getByTestId('held-sign-up-google'));
    await waitFor(() => expect(sb.linkIdentity).toHaveBeenCalledTimes(1));
    expect(new URL(sb.linkIdentity.mock.calls[0]![0].options.redirectTo).searchParams.get('redirect')).toBe('/chats');
  });

  it('with browser storage off, Rejoin still goes to the link the guest is on', async () => {
    sb.rpc.mockResolvedValue({ data: null, error: null });
    render(
      <MemoryRouter initialEntries={['/m/CODE33CODE33CODE33CODE3']}>
        <AfterLeaveActions ctx={ctx()} model={model} goToChat={vi.fn()} /><Where />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rejoin' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/m/CODE33CODE33CODE33CODE3'));
  });

  // Review round 2 (Codex 1): pressed before the leave had landed, the link still said "let in", and the late leave took them out.
  it('Rejoin waits for the leave to land before it asks the host again', async () => {
    rememberGuestCode('CODE22CODE22CODE22CODE2');
    let land: (v: unknown) => void = () => undefined;
    sb.rpc.mockReturnValue(new Promise((r) => { land = r; }));
    const c = { held: true, left: { ended: false }, rejoin: vi.fn(), closeLeft: vi.fn() };
    render(<MemoryRouter initialEntries={['/elsewhere']}><AfterLeaveActions ctx={c as never} model={model} goToChat={vi.fn()} /><Where /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Rejoin' }));
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(c.closeLeft).not.toHaveBeenCalled();
    expect(screen.getByTestId('where').textContent).toBe('/elsewhere');
    await act(async () => { land({ data: null, error: null }); });
    await waitFor(() => expect(c.closeLeft).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('where').textContent).toBe('/m/CODE22CODE22CODE22CODE2');
  });

  it('a leave that never answers does not hold Rejoin for ever', async () => {
    vi.useFakeTimers();
    try {
      sb.rpc.mockReturnValue(new Promise(() => undefined));
      const c = { held: true, left: { ended: false }, rejoin: vi.fn(), closeLeft: vi.fn() };
      render(<MemoryRouter initialEntries={['/m/CODE33CODE33CODE33CODE3']}><AfterLeaveActions ctx={c as never} model={model} goToChat={vi.fn()} /></MemoryRouter>);
      fireEvent.click(screen.getByRole('button', { name: 'Rejoin' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(5_100); });
      expect(c.closeLeft).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failed leave is tried once more', async () => {
    rememberGuestCode('CODE22CODE22CODE22CODE2');
    sb.rpc.mockReset();
    sb.rpc.mockResolvedValueOnce({ data: null, error: { message: 'network' } }).mockResolvedValue({ data: null, error: null });
    render(<MemoryRouter><AfterLeaveActions ctx={ctx()} model={{ mode: 'left', conversationId: 'conv-2', chat: { kind: 'circle' } } as never} goToChat={vi.fn()} /></MemoryRouter>);
    await waitFor(() => expect(sb.rpc.mock.calls.filter((c: unknown[]) => c[0] === 'circle_leave')).toHaveLength(2), { timeout: 4000 });
  });

  it('Leave, Rejoin, Leave again in the same meeting leaves twice; Rejoin cancels a pending retry', async () => {
    rememberGuestCode('CODE22CODE22CODE22CODE2');
    sb.rpc.mockReset();
    sb.rpc.mockResolvedValue({ data: null, error: null });
    const m = (mode: string) => ({ mode, conversationId: 'conv-3', chat: { kind: 'circle' } }) as never;
    const leaves = () => sb.rpc.mock.calls.filter((c: unknown[]) => c[0] === 'circle_leave').length;
    const view = render(<MemoryRouter><AfterLeaveActions ctx={ctx()} model={m('left')} goToChat={vi.fn()} /></MemoryRouter>);
    await waitFor(() => expect(leaves()).toBe(1));
    view.rerender(<MemoryRouter><AfterLeaveActions ctx={ctx()} model={m('group')} goToChat={vi.fn()} /></MemoryRouter>);
    view.rerender(<MemoryRouter><AfterLeaveActions ctx={ctx()} model={m('left')} goToChat={vi.fn()} /></MemoryRouter>);
    await waitFor(() => expect(leaves()).toBe(2));
    // A failed leave, then Rejoin before the retry: no second try.
    sb.rpc.mockResolvedValueOnce({ data: null, error: { message: 'network' } });
    view.rerender(<MemoryRouter><AfterLeaveActions ctx={ctx()} model={m('group')} goToChat={vi.fn()} /></MemoryRouter>);
    view.rerender(<MemoryRouter><AfterLeaveActions ctx={ctx()} model={m('left')} goToChat={vi.fn()} /></MemoryRouter>);
    await waitFor(() => expect(leaves()).toBe(3));
    view.rerender(<MemoryRouter><AfterLeaveActions ctx={ctx()} model={m('group')} goToChat={vi.fn()} /></MemoryRouter>);
    await new Promise((r) => setTimeout(r, 2500));
    expect(leaves()).toBe(3);
  });

  it('a guest whose connection dropped stays in the meeting and rejoins the call', () => {
    sb.rpc.mockClear();
    const c = { held: true, left: { ended: false, lost: true }, rejoin: vi.fn(), closeLeft: vi.fn() } as never;
    render(<MemoryRouter><AfterLeaveActions ctx={c} model={model} goToChat={vi.fn()} /></MemoryRouter>);
    expect(screen.queryByTestId('call-left-back')).toBeNull(); // D11: a guest has no chat page to go back to
    fireEvent.click(screen.getByRole('button', { name: 'Rejoin' }));
    expect((c as { rejoin: ReturnType<typeof vi.fn> }).rejoin).toHaveBeenCalled();
    expect(sb.rpc).not.toHaveBeenCalledWith('circle_leave', expect.anything());
  });

  it('a registered person is not offered the sign-up', () => {
    render(
      <MemoryRouter>
        <AfterLeaveActions ctx={ctx(false)} model={model} goToChat={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('button', { name: 'Rejoin' })).toBeTruthy();
    expect(screen.queryByText('Host your own meetings')).toBeNull();
    expect(screen.getByTestId('call-left-back')).toBeTruthy();
  });
});

describe('The host sees "guest"', () => {
  it('circle_waiting is_guest reaches the waiting person', async () => {
    sb.rpc.mockResolvedValue({
      data: [
        { profile_id: 'a', name: 'Ana', avatar_url: null, avatar_color: null, has_pledged: false, requested_at: 't', is_guest: true },
        { profile_id: 'b', name: 'Bo', avatar_url: null, avatar_color: null, has_pledged: false, requested_at: 't', is_guest: false },
      ],
      error: null,
    });
    const people = await getWaiting('conv-1');
    expect(people.map((p) => p.isGuest)).toEqual([true, false]);
  });

  it('the popup line carries the label for a guest only', () => {
    expect(wantsToJoinText([{ name: 'Ana', isGuest: true }])).toBe('Ana (guest) wants to join this call');
    expect(wantsToJoinText([{ name: 'Bo', isGuest: false }])).toBe('Bo wants to join this call');
  });

  it('circle_guests ids are read, and a refusal is no labels', async () => {
    sb.rpc.mockResolvedValueOnce({ data: ['a', 'c'], error: null });
    expect(await getGuestIds('conv-1')).toEqual(['a', 'c']);
    sb.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501' } });
    expect(await getGuestIds('conv-1')).toEqual([]);
  });

  const person = (identity: string, name: string, slug: string | null) => ({ identity, name, isLocal: false, micMuted: false, slug, avatarUrl: null, avatarColor: null, hasPledged: false });

  it('the people panel marks a guest, and a registered viewer still gets profile links', () => {
    auth.value = { session: { user: { id: 'r', is_anonymous: false } } };
    render(<MemoryRouter><CallPeoplePanel people={[person('a', 'Ana', 'ana'), person('b', 'Bo', 'bo')]} guestIds={new Set(['a'])} onClose={vi.fn()} /></MemoryRouter>);
    expect(screen.getAllByTestId('guest-label')).toHaveLength(1);
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });

  it('a guest viewing the people panel gets no profile links (they lead outside the meeting)', () => {
    render(<MemoryRouter><CallPeoplePanel people={[person('a', 'Ana', 'ana'), person('b', 'Bo', 'bo')]} guestIds={new Set(['a'])} profileLinks={false} onClose={vi.fn()} /></MemoryRouter>);
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    expect(screen.getByText('Bo')).toBeTruthy();
  });
});

describe('The meeting panel gives a guest no profile links', () => {
  it('MeetingPeoplePanel passes profileLinks=false when the call context says held, true otherwise', async () => {
    const { MeetingPeoplePanel } = await import('@/app/pages/chat/meeting/MeetingPeoplePanel');
    const { CallContext } = await import('@/app/contexts/call-context');
    const people = [{ identity: 'b', name: 'Bo', isLocal: false, micMuted: false, slug: 'bo', avatarUrl: null, avatarColor: null, hasPledged: false }];
    sb.rpc.mockResolvedValue({ data: [], error: null });
    const view = (held: boolean) => (
      <CallContext.Provider value={{ held } as never}>
        <MemoryRouter>
          <MeetingPeoplePanel conversationId={null} chat={null} people={people} onClose={vi.fn()} />
        </MemoryRouter>
      </CallContext.Provider>
    );
    const { unmount } = render(view(true));
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    unmount();
    render(view(false));
    expect(screen.getAllByRole('link')).toHaveLength(1);
  });
});
