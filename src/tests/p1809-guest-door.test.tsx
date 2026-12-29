/**
 * @file p1809-guest-door.test.tsx
 * @description P1809: the door of /m/:code for someone with no account (D7): the two doors, the name and the terms line, one account per
 * press and per retry, a held account with and without a profile, and a registered person unaffected.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn(), peekDoor: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
const sb = vi.hoisted(() => ({
  session: null as null | { user: { id: string; is_anonymous: boolean } },
  getSession: vi.fn(),
  signInAnonymously: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: sb.getSession, signInAnonymously: sb.signInAnonymously }, rpc: sb.rpc } }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: vi.fn() } }));
const room = vi.hoisted(() => ({ value: { start: vi.fn(() => Promise.resolve()), screenOpen: false } }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => room.value }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <div /> }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { enterAsGuest } from '@/app/data/guest-account';
import { forgetGuestCode, heldReturnPath, rememberGuestCode } from '@/app/data/guest-scope';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { allowMicrophone } from '@/tests/helpers/p1857-mic-allowed';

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

const toDoor2 = () => fireEvent.click(screen.getByRole('button', { name: 'Join as guest' }));
const fill = (name: string) => {
  fireEvent.change(screen.getByLabelText('Enter your name'), { target: { value: name } });
};
const ask = () => fireEvent.click(screen.getByRole('button', { name: 'Ask to join' }));

let restoreMic = () => {};
afterEach(() => restoreMic());
beforeEach(() => {
  vi.clearAllMocks();
  restoreMic = allowMicrophone();
  forgetGuestCode();
  sb.session = null;
  sb.getSession.mockImplementation(async () => ({ data: { session: sb.session } }));
  sb.signInAnonymously.mockImplementation(async () => {
    sb.session = { user: { id: 'held-1', is_anonymous: true } };
    return { data: {}, error: null };
  });
  sb.rpc.mockResolvedValue({ data: { id: 'held-1' }, error: null });
  svc.peekDoor.mockResolvedValue({ state: 'open', hostName: null });
  svc.askToJoin.mockResolvedValue(peek('waiting'));
  svc.peekMeeting.mockResolvedValue(peek('can_ask'));
  auth.value = { user: null, session: null, isLoading: false, sessionChecked: true, refreshProfile };
  // The real provider reads the new profile into `user` here; the page then sees a signed-in held account.
  refreshProfile.mockImplementation(async () => {
    auth.value = { ...auth.value, session: sb.session, user: { id: 'held-1' } };
  });
});

describe('P1809 door', () => {
  // Changed (founder, 2026-12-15): the person's own tile with its two toggles.
  // Changed (P1955, founder 2026-12-29): registering comes first (Google, then email), guest is the last and smallest choice.
  it('door 1 offers Google, then email, then guest, with the terms line above them', async () => {
    renderPage();
    expect(await screen.findByText('Join the meeting')).toBeTruthy();
    expect(screen.getAllByRole('button').map((b) => b.textContent || b.getAttribute('aria-label'))).toEqual(['Microphone and speaker', 'Turn on microphone', 'Camera', 'Turn on camera', 'Continue with Google', 'Continue with email', 'Join as guest']); // P1857 round 7, D104 (it replaced D59's phone button): each toggle with its device arrow, on a phone as on a desktop. Round 8, D105: this test gives no sound, so the microphone never shows on
    const line = screen.getByTestId('signup-terms-line');
    expect(line.textContent).toBe('By continuing, you agree to our Terms. Read our Privacy Policy.');
    expect(line.compareDocumentPosition(screen.getByRole('button', { name: 'Continue with Google' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // P1781: read before the press
    expect(svc.peekMeeting).not.toHaveBeenCalled();
  });

  // P1955: an ordinary sign-in from a guest session makes a second account and loses the guest's meeting.
  it('a browser that holds a guest session is never offered Google or email here', async () => {
    sb.session = { user: { id: 'held-1', is_anonymous: true } };
    auth.value = { ...auth.value, session: sb.session };
    renderPage();
    expect(await screen.findByLabelText('Enter your name')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Continue with Google' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue with email' })).toBeNull();
    expect(screen.queryByTestId('door-other-ways')).toBeNull();
  });

  // P1955: the usual shape, a guest whose profile is there: the page reads the meeting, and there is no first screen at all.
  it('a guest with a profile is never offered Google or email here either', async () => {
    sb.session = { user: { id: 'held-1', is_anonymous: true } };
    auth.value = { ...auth.value, session: sb.session, user: { id: 'held-1', name: 'Old Guest' } };
    renderPage();
    expect(await screen.findByRole('button', { name: 'Ask to join' })).toBeTruthy();
    for (const name of ['Continue with Google', 'Continue with email', 'Join as guest']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  // P1809 D13.2 "a dead link makes no account", now also for the two ways that register (P1955).
  // Changed (P1955, founder 2026-12-29): the email is asked on this page, so the press that reads the link is the one that sends it.
  it.each(['Continue with Google', 'Email me a link'])('%s reads the link again: one the host has replaced since leads nowhere', async (name) => {
    renderPage();
    await screen.findByText('Join the meeting');
    if (name !== 'Continue with Google') {
      fireEvent.click(screen.getByRole('button', { name: 'Continue with email' }));
      fill('Ana');
      fireEvent.change(screen.getByLabelText('Enter your email'), { target: { value: 'ana@example.com' } });
    }
    svc.peekDoor.mockResolvedValue({ state: 'gone', hostName: null });
    fireEvent.click(screen.getByRole('button', { name }));
    expect(await screen.findByText('This meeting link no longer works')).toBeTruthy();
    expect(screen.queryByTestId('elsewhere')).toBeNull();
    expect(localStorage.getItem('cp-signup-terms-tick')).toBeNull(); // the press records nothing either
  });

  it('a dead link offers none of the three choices', async () => {
    svc.peekDoor.mockResolvedValue({ state: 'gone', hostName: null });
    renderPage();
    expect(await screen.findByText('This meeting link no longer works')).toBeTruthy();
    for (const name of ['Continue with Google', 'Continue with email', 'Join as guest']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  // Changed (founder, 2026-12-16, D13): no tick box; one line under the button, and the press is the acceptance (as P1781).
  // Changed (P1955, founder 2026-12-29): the title stays, and the way back stands under the button.
  it('door 2: the same title, name field, Ask to join, the terms line under it, and a way back to door 1', async () => {
    renderPage();
    await screen.findByText('Join the meeting');
    toDoor2();
    expect(screen.getByText('Join the meeting')).toBeTruthy();
    const field = screen.getByLabelText('Enter your name') as HTMLInputElement;
    expect(field.maxLength).toBe(60);
    expect(screen.queryByRole('checkbox')).toBeNull();
    const line = screen.getByTestId('signup-terms-line');
    expect(line.textContent).toBe('By joining, you agree to our Terms. Read our Privacy Policy.');
    expect([...line.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/terms-of-service', '/privacy-policy']);
    expect(screen.getByRole('button', { name: 'Ask to join' }).compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ask to join' }).compareDocumentPosition(screen.getByRole('button', { name: 'Other ways to join' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 360)); }); // P1955: a quicker press is a double click
    fireEvent.click(screen.getByTestId('door-other-ways'));
    expect(await screen.findByRole('button', { name: 'Join as guest' })).toBeTruthy();
  });

  it('a blank (spaces only) name is refused in place, before any account exists', () => {
    renderPage();
    toDoor2();
    fill('   ');
    ask();
    expect(screen.getByTestId('door-error').textContent).toBe('Enter your name to join.');
    expect(sb.signInAnonymously).not.toHaveBeenCalled();
  });

  it('one press: one anonymous sign-in, guest_enter with the trimmed name and current terms, the profile read, the ask, the waiting screen', async () => {
    renderPage();
    toDoor2();
    fill('  Ana  ');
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
    fill('Ana');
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
    fill('Ana');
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
    fill('Ana');
    ask();
    // The account and profile exist, so the page reads the meeting again and offers the ordinary ask.
    await screen.findByText('Ada Lovelace invited you to a meeting');
    expect(screen.queryByLabelText('Enter your name')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Ask to join' }));
    expect(await screen.findByText(WAITING)).toBeTruthy();
    expect(sb.signInAnonymously).toHaveBeenCalledTimes(1);
    expect(sb.rpc.mock.calls.filter((c) => c[0] === 'guest_enter')).toHaveLength(1);
  });

  it('a held session with no profile yet shows door 2 (never a skeleton, never the signed-in page), with no way back', () => {
    sb.session = { user: { id: 'held-1', is_anonymous: true } };
    auth.value = { ...auth.value, session: sb.session, user: null };
    renderPage();
    expect(screen.getByLabelText('Enter your name')).toBeTruthy();
    expect(screen.queryByTestId('door-other-ways')).toBeNull();
    expect(screen.queryByTestId('meeting-link-loading')).toBeNull();
    expect(svc.peekMeeting).not.toHaveBeenCalled();
  });

  it('a held account that already has a profile skips the door', async () => {
    auth.value = { ...auth.value, session: { user: { id: 'held-1', is_anonymous: true } }, user: { id: 'held-1' } };
    renderPage();
    expect(await screen.findByText('Ada Lovelace invited you to a meeting')).toBeTruthy();
    expect(screen.queryByLabelText('Enter your name')).toBeNull();
  });

  it('a registered signed-in person sees today\'s page, with no door', async () => {
    auth.value = { ...auth.value, session: { user: { id: 'u1', is_anonymous: false } }, user: { id: 'u1' } };
    renderPage();
    expect(await screen.findByRole('button', { name: 'Ask to join' })).toBeTruthy();
    expect(screen.queryByText('Join as guest')).toBeNull();
    expect(sb.signInAnonymously).not.toHaveBeenCalled();
  });

  it('never makes a held account over a registered session', async () => {
    sb.session = { user: { id: 'u1', is_anonymous: false } };
    await expect(enterAsGuest('Ana')).rejects.toThrow();
    expect(sb.signInAnonymously).not.toHaveBeenCalled();
  });
});

describe('P1809 D11: the guest stays on the meeting link, the call lies over it', () => {
  const member = { ...peek('member'), conversationId: 'conv-1' };
  const refresh = vi.fn(async () => []);
  const tree = (code = CODE) => (
    <ChatContext.Provider value={{ chats: [], refresh } as unknown as ChatContextValue}>
      <MemoryRouter initialEntries={[`/m/${code}`]}>
        <Routes>
          <Route path="/m/:code" element={<MeetingLinkPage />} />
          <Route path="*" element={<div data-testid="elsewhere" />} />
        </Routes>
      </MemoryRouter>
    </ChatContext.Provider>
  );
  const setScreen = (view: ReturnType<typeof render>, open: boolean) => {
    room.value = { ...room.value, screenOpen: open };
    view.rerender(tree());
  };
  const asGuest = (anonymous = true) => {
    auth.value = { ...auth.value, session: { user: { id: 'held-1', is_anonymous: anonymous } }, user: { id: 'held-1' } };
    room.value = { start: vi.fn(() => Promise.resolve()), screenOpen: false };
  };
  /** The page shows "Ask to join", the guest presses it, and the answer is that the host let them in. */
  const askAndGetIn = async () => {
    svc.askToJoin.mockResolvedValue(member);
    svc.peekMeeting.mockResolvedValue(member);
    fireEvent.click(await screen.findByRole('button', { name: 'Ask to join' }));
    await act(async () => { await Promise.resolve(); });
  };
  const letIn = async () => {
    const view = render(tree());
    await askAndGetIn();
    await waitFor(() => expect(room.value.start).toHaveBeenCalledTimes(1));
    return view;
  };

  it('let in: the call starts, the page stays, and the chat list is read again for the call screen\'s name and chat', async () => {
    asGuest();
    // P1857 D105: a microphone that cannot be opened joins muted, so this browser has one.
    const had = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }), enumerateDevices: async () => [{ kind: 'audioinput' }] } });
    await letIn();
    if (had) Object.defineProperty(navigator, 'mediaDevices', had);
    else delete (navigator as unknown as Record<string, unknown>).mediaDevices;
    expect(room.value.start).toHaveBeenCalledWith('conv-1', { muted: false, camera: false, micOptional: true }); // the tile's two choices
    expect(screen.queryByTestId('elsewhere')).toBeNull();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('control: a registered person who is in already goes to the chat page, and the call starts', async () => {
    asGuest(false);
    svc.peekMeeting.mockResolvedValue(member);
    render(tree());
    expect(await screen.findByTestId('elsewhere')).toBeTruthy();
    expect(room.value.start).toHaveBeenCalledWith('conv-1', { micOptional: true, unpressed: true }); // P1857 D84
  });

  // Review round (Opus 3): a reload, or the link in a second tab, joined with the microphone on and took the call over.
  it('opened while already let in (a reload, a second tab): the call waits for a press', async () => {
    asGuest();
    svc.peekMeeting.mockResolvedValue(member);
    render(tree());
    const rejoin = await screen.findByRole('button', { name: 'Rejoin' });
    expect(room.value.start).not.toHaveBeenCalled();
    fireEvent.click(rejoin);
    expect(room.value.start).toHaveBeenCalledWith('conv-1', { micOptional: true });
  });

  it('the call closed after they left: the page reads the meeting again and offers Ask to join', async () => {
    asGuest();
    const view = await letIn();
    setScreen(view, true);
    svc.peekMeeting.mockResolvedValue(peek('can_ask'));
    setScreen(view, false);
    expect(await screen.findByRole('button', { name: 'Ask to join' })).toBeTruthy();
    expect(room.value.start).toHaveBeenCalledTimes(1);
  });

  // Review round (Codex 2, Opus 1): they were left on a second "Rejoin", and lost the choices made while waiting.
  it('Leave, Rejoin, and let in again: the call starts again without another press', async () => {
    asGuest();
    const view = await letIn();
    setScreen(view, true);
    svc.peekMeeting.mockResolvedValue(peek('can_ask'));
    setScreen(view, false);
    await askAndGetIn();
    await waitFor(() => expect(room.value.start).toHaveBeenCalledTimes(2));
  });

  it('while a call screen (the call, or "You left the meeting") lies over the page, the page has no Rejoin of its own', async () => {
    asGuest();
    const view = await letIn();
    setScreen(view, true);
    await screen.findByTestId('meeting-link-member');
    expect(screen.queryByRole('button', { name: 'Rejoin' })).toBeNull();
    setScreen(view, false);
    expect(await screen.findByRole('button', { name: 'Rejoin' })).toBeTruthy();
  });

  it('the call closed and they are still let in: Rejoin is a press, never a call that starts by itself', async () => {
    asGuest();
    const view = await letIn();
    setScreen(view, true);
    const reads = svc.peekMeeting.mock.calls.length;
    setScreen(view, false);
    await waitFor(() => expect(svc.peekMeeting).toHaveBeenCalledTimes(reads + 1));
    const rejoin = await screen.findByRole('button', { name: 'Rejoin' });
    await act(async () => { await Promise.resolve(); });
    expect(room.value.start).toHaveBeenCalledTimes(1);
    fireEvent.click(rejoin);
    expect(room.value.start).toHaveBeenCalledTimes(2);
  });

  // Review round 2 (Codex 2): two looks while waiting overlapped, and the older one answered last.
  it('a late "waiting" answer does not bring the waiting screen back after they were let in', async () => {
    asGuest();
    vi.useFakeTimers();
    try {
      let late: (v: unknown) => void = () => undefined;
      svc.peekMeeting
        .mockResolvedValueOnce(peek('waiting'))
        .mockReturnValueOnce(new Promise((r) => { late = r; }))
        .mockResolvedValue(member);
      render(tree());
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByText(WAITING)).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
      expect(room.value.start).toHaveBeenCalledTimes(1);
      await act(async () => { late(peek('waiting')); });
      expect(screen.queryByText(WAITING)).toBeNull();
      expect(screen.getByTestId('meeting-link-member')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  // Review round (Opus 6): the finished sign-up was read as "the call screen closed", which moved the page under the call.
  it('signing up during the call does not count as the call closing', async () => {
    asGuest();
    const view = await letIn();
    setScreen(view, true);
    const reads = svc.peekMeeting.mock.calls.length;
    auth.value = { ...auth.value, session: { user: { id: 'held-1', is_anonymous: false } } };
    view.rerender(tree());
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(svc.peekMeeting).toHaveBeenCalledTimes(reads);
    expect(screen.queryByTestId('elsewhere')).toBeNull();
  });

  // Review round (Codex 5, Opus 2): only the door remembered the link, so a second meeting's guest was sent to the first.
  it('a guest\'s way back is the meeting they opened last, and a dead link does not replace it', async () => {
    asGuest();
    rememberGuestCode('B'.repeat(22));
    const { unmount } = render(tree());
    await screen.findByRole('button', { name: 'Ask to join' });
    expect(heldReturnPath()).toBe(`/m/${CODE}`);
    unmount();
    svc.peekMeeting.mockResolvedValue({ ...peek('gone'), host: null });
    render(tree('C'.repeat(22)));
    await waitFor(() => expect(svc.peekMeeting).toHaveBeenCalledWith('C'.repeat(22)));
    await act(async () => { await Promise.resolve(); });
    expect(heldReturnPath()).toBe(`/m/${CODE}`);
  });
});
