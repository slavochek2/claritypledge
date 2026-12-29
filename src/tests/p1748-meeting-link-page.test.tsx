/**
 * @file p1748-meeting-link-page.test.tsx
 * @description P1748: the /m/:code page, every state; one primary button at most per state.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn(), peekDoor: vi.fn(async () => ({ state: 'open', hostName: null })) }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
const google = vi.hoisted(() => vi.fn(async (): Promise<{ error: Error | null }> => ({ error: null })));
vi.mock('@/app/data/api', async (orig) => ({ ...(await orig<object>()), signInWithGoogle: google }));
const analyticsMock = vi.hoisted(() => ({ stopSessionRecording: vi.fn(), track: vi.fn() }));
vi.mock('@/lib/mixpanel', () => ({ analytics: analyticsMock }));
const callMock = vi.hoisted(() => ({ start: vi.fn(() => Promise.resolve()) }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => callMock }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <div data-testid="focus-header" /> }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { allowMicrophone } from '@/tests/helpers/p1857-mic-allowed';

const CODE = 'A'.repeat(22);
const host = { name: 'Ada Lovelace', avatarUrl: null, avatarColor: null, hasPledged: false };
const peek = (state: string, extra: Record<string, unknown> = {}) => ({ state, conversationId: null, host, ...extra });

function Where() {
  const { pathname, search } = useLocation();
  return <div data-testid="where" data-search={search}>{pathname}</div>;
}
function renderAt(code = CODE) {
  return render(
    <MemoryRouter initialEntries={[`/m/${code}`]}>
      <Routes>
        <Route path="/m/:code" element={<MeetingLinkPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}
const buttons = () => screen.queryAllByRole('button');
/** The page's own buttons, without the tile's two icon toggles. */
const named = () => buttons().map((b) => b.textContent).filter(Boolean);

let restoreMic = () => {};
beforeEach(() => {
  vi.clearAllMocks();
  restoreMic = allowMicrophone();
  auth.value = { user: { id: 'u1' }, isLoading: false, sessionChecked: true };
});
afterEach(() => { vi.useRealTimers(); restoreMic(); });

describe('MeetingLinkPage', () => {
  it('an invalid code is the gone state, with no network', () => {
    renderAt('short');
    expect(screen.getByText('This meeting link no longer works')).toBeTruthy();
    expect(svc.peekMeeting).not.toHaveBeenCalled();
  });

  // Changed (P1809, founder 2026-12-15): the screens before the call carry the person's tile.
  // Changed (P1955, founder 2026-12-29): Google, then email, then guest.
  it('signed out: the door: Google, email, guest, and no read of the meeting', async () => {
    auth.value = { user: null, isLoading: false, sessionChecked: true };
    renderAt();
    expect(await screen.findByText('Join the meeting')).toBeTruthy();
    expect(named()).toEqual(['Continue with Google', 'Continue with email', 'Join as guest']);
    expect(svc.peekMeeting).not.toHaveBeenCalled();
  });

  it('signed out: Continue with Google signs in with this meeting as the way back', async () => {
    auth.value = { user: null, isLoading: false, sessionChecked: true };
    renderAt();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' })); });
    expect(google).toHaveBeenCalledTimes(1);
    expect(google).toHaveBeenCalledWith('signup', expect.objectContaining({ redirect: `/m/${CODE}` }));
    expect(svc.askToJoin).not.toHaveBeenCalled(); // signing in seats nobody
  });

  it('signed out: Google cannot be reached: the page says so, and guest still works', async () => {
    auth.value = { user: null, isLoading: false, sessionChecked: true };
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    google.mockResolvedValueOnce({ error: new Error('offline') });
    renderAt();
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByText('Unable to connect to Google. Please try again.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Join as guest' }));
    expect(screen.getByLabelText('Enter your name')).toBeTruthy();
  });

  // P1955 (founder, 2026-12-29): the email is asked on this page, not on /signup, which looked like another product.
  it('signed out: Continue with email stays on this page', async () => {
    auth.value = { user: null, isLoading: false, sessionChecked: true };
    renderAt();
    fireEvent.click(screen.getByRole('button', { name: 'Continue with email' }));
    expect(await screen.findByLabelText('Enter your email')).toBeTruthy();
    expect(screen.queryByTestId('where')).toBeNull();
  });

  it('shows a skeleton while the first look is out', () => {
    svc.peekMeeting.mockReturnValue(new Promise(() => undefined));
    renderAt();
    expect(screen.getByTestId('meeting-link-loading')).toBeTruthy();
  });

  it('a member goes straight into the meeting: its chat, and the call joined (founder UAT 2026-12-10)', async () => {
    callMock.start.mockClear();
    svc.peekMeeting.mockResolvedValue(peek('member', { conversationId: 'conv-1' }));
    renderAt();
    expect((await screen.findByTestId('where')).textContent).toBe('/chats/c/conv-1');
    expect(callMock.start).toHaveBeenCalledWith('conv-1', { micOptional: true, unpressed: true }); // P1857 D84: refused, they are in muted
  });

  it('can_ask: host line, one primary "Ask to join"; pressing asks and moves to waiting', async () => {
    svc.peekMeeting.mockResolvedValue(peek('can_ask'));
    svc.askToJoin.mockResolvedValue(peek('waiting'));
    renderAt();
    expect(await screen.findByText('Ada Lovelace invited you to a meeting')).toBeTruthy();
    expect(named()).toEqual(['Ask to join']);
    fireEvent.click(screen.getByRole('button', { name: 'Ask to join' }));
    expect(await screen.findByText('Please wait until a meeting host brings you into the call')).toBeTruthy();
    expect(svc.askToJoin).toHaveBeenCalledWith(CODE);
  });

  it('waiting: only a secondary Cancel; cancel returns to can_ask', async () => {
    svc.peekMeeting.mockResolvedValue(peek('waiting'));
    svc.cancelAsk.mockResolvedValue(undefined);
    renderAt();
    await screen.findByText('Please wait until a meeting host brings you into the call');
    // P1825: the waiting screen also has the round mic and camera toggles (icon only); Cancel is the only worded button.
    expect(buttons().map((b) => b.textContent).filter(Boolean)).toEqual(['Cancel']);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Ask to join' })).toBeTruthy();
    expect(svc.cancelAsk).toHaveBeenCalledWith(CODE);
  });

  // P1748 /finish round 12: the host acted between two polls; Cancel must follow the server, not strand the page.
  it('waiting: Cancel after the host already let you in goes to the chat', async () => {
    svc.peekMeeting.mockResolvedValueOnce(peek('waiting')).mockResolvedValue(peek('member', { conversationId: 'c9' }));
    svc.cancelAsk.mockResolvedValue(undefined);
    renderAt();
    await screen.findByText('Please wait until a meeting host brings you into the call');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect((await screen.findByTestId('where')).textContent).toBe('/chats/c/c9');
  });

  // P1748 /finish round 13: the read that follows Cancel must not undo an Ask pressed while it was out.
  it('waiting: a late read after Cancel does not undo a new Ask', async () => {
    let lateRead!: (v: unknown) => void;
    svc.peekMeeting
      .mockResolvedValueOnce(peek('waiting'))
      .mockImplementationOnce(() => new Promise((r) => (lateRead = r)))
      .mockResolvedValue(peek('waiting'));
    svc.cancelAsk.mockResolvedValue(undefined);
    svc.askToJoin.mockResolvedValue(peek('waiting'));
    renderAt();
    await screen.findByText('Please wait until a meeting host brings you into the call');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask to join' }));
    await screen.findByText('Please wait until a meeting host brings you into the call');
    await act(async () => lateRead(peek('can_ask')));
    expect(screen.getByText('Please wait until a meeting host brings you into the call')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask to join' })).toBeNull();
  });

  it('waiting: a failed Cancel shows the error and stays waiting', async () => {
    svc.peekMeeting.mockResolvedValue(peek('waiting'));
    svc.cancelAsk.mockRejectedValue(new Error('x'));
    renderAt();
    await screen.findByText('Please wait until a meeting host brings you into the call');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByTestId('meeting-link-error')).toBeTruthy();
    expect(screen.getByTestId('meeting-link-waiting')).toBeTruthy();
  });

  it('stops session recording on mount', async () => {
    svc.peekMeeting.mockResolvedValue(peek('gone'));
    renderAt();
    await screen.findByTestId('meeting-link-gone');
    expect(analyticsMock.stopSessionRecording).toHaveBeenCalled();
  });

  it('waiting: polls every 4 s while visible and follows to the chat when let in', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    svc.peekMeeting.mockResolvedValueOnce(peek('waiting')).mockResolvedValue(peek('member', { conversationId: 'conv-9' }));
    renderAt();
    await screen.findByText('Please wait until a meeting host brings you into the call');
    expect(svc.peekMeeting).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/chats/c/conv-9'));
  });

  // P1748 /finish round 14: no read that started before a press may undo it.
  it('waiting: a poll that lands after Cancel does not bring the wait back', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let late!: (v: unknown) => void;
    svc.peekMeeting
      .mockResolvedValueOnce(peek('waiting'))
      .mockImplementationOnce(() => new Promise((r) => (late = r)))
      .mockResolvedValue(peek('can_ask'));
    svc.cancelAsk.mockResolvedValue(undefined);
    renderAt();
    await screen.findByText('Please wait until a meeting host brings you into the call');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    expect(svc.peekMeeting).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await screen.findByRole('button', { name: 'Ask to join' });
    await act(async () => late(peek('waiting')));
    expect(screen.getByRole('button', { name: 'Ask to join' })).toBeTruthy();
    expect(screen.queryByText('Please wait until a meeting host brings you into the call')).toBeNull();
  });

  it('moving to another meeting link never shows the previous link\'s state', async () => {
    const B = 'B'.repeat(22);
    svc.peekMeeting.mockImplementation((c: string) => (c === CODE ? Promise.resolve(peek('full')) : new Promise(() => {})));
    function GoB() {
      const nav = useNavigate();
      return <button type="button" onClick={() => nav(`/m/${B}`)}>go-b</button>;
    }
    render(
      <MemoryRouter initialEntries={[`/m/${CODE}`]}>
        <GoB />
        <Routes>
          <Route path="/m/:code" element={<MeetingLinkPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('This meeting is full')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'go-b' }));
    await waitFor(() => expect(svc.peekMeeting).toHaveBeenCalledWith(B));
    expect(screen.queryByText('This meeting is full'), 'A state shown on B').toBeNull();
  });

  it.each([
    ['declined', "Ada Lovelace didn't let you in"],
    ['full', 'This meeting is full'],
    ['gone', 'This meeting link no longer works'],
  ])('%s: the line, and no primary button', async (state, line) => {
    svc.peekMeeting.mockResolvedValue(peek(state));
    renderAt();
    expect(await screen.findByText(line)).toBeTruthy();
    expect(buttons()).toHaveLength(0);
  });

  it('a failed first look offers one primary "Try again"', async () => {
    svc.peekMeeting.mockRejectedValueOnce(new Error('x')).mockResolvedValue(peek('can_ask'));
    renderAt();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Ask to join' })).toBeTruthy();
  });
});
