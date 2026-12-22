/** P1809, review round 5 and the live test after it: hidden tabs, a dead link's camera, a lost camera, Sign in after the call, a guest whose profile did not load. */
import { readFileSync } from 'node:fs';
import { useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const CODE = 'A'.repeat(22);
const HELD = { user: { id: 'held-1', is_anonymous: true } };
const auth = vi.hoisted(() => ({ use: () => ({}) as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.use() }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn(), peekDoor: vi.fn(), leaveMeeting: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
const room = vi.hoisted(() => ({ start: async () => undefined, screenOpen: false }));
const entry = vi.hoisted(() => ({ enterAsGuest: vi.fn() }));
vi.mock('@/app/data/guest-account', async (orig) => ({ ...(await orig<object>()), ...entry }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => room }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { AfterEndOffer, AfterLeaveActions } from '@/app/components/calls/AfterLeaveActions';
import { SignUpToContinue } from '@/app/components/guest/SignUpToContinue';
import { whenVisible } from '@/auth/stored-session';
import { buttonVariants } from '@/components/ui/button';
import { screenModel } from '@/app/components/calls/call-screen-model';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const stop = vi.fn();
const ended: Array<() => void> = [];
const track = { stop, addEventListener: (_: string, fn: () => void) => ended.push(fn) };
const signedOut = { user: null, session: null, isLoading: false, sessionChecked: true, signOut: vi.fn(async () => undefined), refreshProfile: vi.fn(async () => undefined) };
const Where = () => { const l = useLocation(); return <div data-testid="where">{l.pathname + l.search}</div>; };
const page = () => (
  <MemoryRouter initialEntries={[`/m/${CODE}`]}>
    <Routes><Route path="/m/:code" element={<MeetingLinkPage />} /><Route path="*" element={<Where />} /></Routes>
  </MemoryRouter>
);
const link = () => render(page());
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const visibility = (v: string) => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });

beforeEach(() => {
  vi.clearAllMocks();
  ended.length = 0;
  room.screenOpen = false;
  visibility('visible');
  auth.use = () => signedOut;
  svc.peekDoor.mockResolvedValue({ state: 'open', hostName: 'Hana' });
  svc.askToJoin.mockResolvedValue({ state: 'waiting', conversationId: null, host: { name: 'Hana', avatarUrl: null, avatarColor: null, hasPledged: false } });
  entry.enterAsGuest.mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [track] })), enumerateDevices: async () => [{ kind: 'audioinput' }] } });
});

describe('the first screen', () => {
  it('asks for the host only once the tab is looked at', async () => {
    visibility('hidden');
    link();
    await act(async () => { await Promise.resolve(); });
    expect(svc.peekDoor).not.toHaveBeenCalled();
    visibility('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByRole('heading', { name: 'Hana invited you to a meeting' })).toBeTruthy();
    expect(svc.peekDoor).toHaveBeenCalledTimes(1);
  });

  it('a link that turns out dead turns the camera off', async () => {
    let answer!: (d: unknown) => void;
    svc.peekDoor.mockReturnValue(new Promise((r) => { answer = r; }));
    link();
    press('Turn on camera');
    await screen.findByTestId('guest-preview');
    expect(stop).not.toHaveBeenCalled();
    await act(async () => answer({ state: 'gone', hostName: null }));
    expect(await screen.findByText('This meeting link no longer works')).toBeTruthy();
    const opened = vi.mocked(navigator.mediaDevices.getUserMedia).mock.calls.length; // D105: the allowed microphone as well
    expect(stop).toHaveBeenCalledTimes(opened);
  });

  it('a camera that is unplugged shows as off', async () => {
    link();
    press('Turn on camera');
    await screen.findByTestId('guest-preview');
    act(() => ended.forEach((fn) => fn()));
    expect(screen.queryByTestId('guest-preview')).toBeNull();
    expect(screen.getByRole('button', { name: 'Turn on camera' })).toBeTruthy();
  });
});

describe('Ask to join', () => {
  const fill = () => {
    press('Continue as guest');
    fireEvent.change(screen.getByTestId('door-name-input'), { target: { value: 'Gina' } });
  };

  // As AuthContext: refreshProfile belongs to the render it came from, and does nothing for a render with nobody signed in.
  const likeAuthContext = (loads: () => boolean) => {
    let now = { session: null as unknown, user: null as unknown };
    const subs = new Set<() => void>();
    const set = (next: Partial<typeof now>) => { now = { ...now, ...next }; act(() => subs.forEach((fn) => fn())); };
    auth.use = function useFakeAuth() {
      const seen = useSyncExternalStore((fn) => { subs.add(fn); return () => subs.delete(fn); }, () => now);
      return { ...signedOut, ...seen, refreshProfile: async (o?: { whileVisible?: AbortSignal }) => { if (o?.whileVisible) await whenVisible(o.whileVisible); if (seen.session && loads()) set({ user: { id: 'held-1', name: 'Gina' } }); } };
    };
    entry.enterAsGuest.mockImplementation(async () => { if (!now.session) set({ session: HELD }); });
  };

  it('loads the new account\'s profile itself, not only by luck of the background read', async () => {
    likeAuthContext(() => true);
    link();
    fill();
    press('Ask to join');
    expect(await screen.findByText('Please wait until a meeting host brings you into the call')).toBeTruthy();
  });

  // The live test: the press left "already answered" behind, so the read after the call was skipped and Rejoin went nowhere.
  it('the page reads the meeting again after the call', async () => {
    likeAuthContext(() => true);
    const view = link();
    fill();
    press('Ask to join');
    await screen.findByText('Please wait until a meeting host brings you into the call');
    expect(svc.peekMeeting).not.toHaveBeenCalled();
    svc.peekMeeting.mockResolvedValue({ state: 'can_ask', conversationId: null, host: { name: 'Hana', avatarUrl: null, avatarColor: null, hasPledged: false } });
    for (const open of [true, false]) { room.screenOpen = open; view.rerender(page()); }
    expect(await screen.findByRole('button', { name: 'Ask to join' })).toBeTruthy();
    expect(svc.peekMeeting).toHaveBeenCalledTimes(1);
  });

  it('a person who switches tab during the press still knocks, and the profile is read when they are back', async () => {
    let reads = 0;
    likeAuthContext(() => { reads += 1; return true; });
    const signsIn = entry.enterAsGuest.getMockImplementation()!;
    entry.enterAsGuest.mockImplementation(async () => { await signsIn(); visibility('hidden'); });
    link();
    fill();
    press('Ask to join');
    await waitFor(() => expect(svc.askToJoin).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(reads).toBe(0);
    visibility('visible');
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByText('Please wait until a meeting host brings you into the call')).toBeTruthy();
    expect(reads).toBe(1);
  });

  it('a person who switches tab and then leaves the page: no profile read when they are back', async () => {
    let reads = 0;
    likeAuthContext(() => { reads += 1; return true; });
    const signsIn = entry.enterAsGuest.getMockImplementation()!;
    entry.enterAsGuest.mockImplementation(async () => { await signsIn(); visibility('hidden'); });
    const view = link();
    fill();
    press('Ask to join');
    await waitFor(() => expect(svc.askToJoin).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    view.unmount();
    visibility('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await new Promise((r) => setTimeout(r, 20)); });
    expect(reads).toBe(0);
  });

  it('a knock that fails in a hidden tab: once back, the profile is there and the page reads the meeting', async () => {
    likeAuthContext(() => true);
    svc.askToJoin.mockRejectedValue(new Error('offline'));
    svc.peekMeeting.mockResolvedValue({ state: 'can_ask', conversationId: null, host: { name: 'Hana', avatarUrl: null, avatarColor: null, hasPledged: false } });
    const signsIn = entry.enterAsGuest.getMockImplementation()!;
    entry.enterAsGuest.mockImplementation(async () => { await signsIn(); visibility('hidden'); });
    link();
    fill();
    press('Ask to join');
    await waitFor(() => expect(svc.askToJoin).toHaveBeenCalledTimes(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(svc.peekMeeting).not.toHaveBeenCalled();
    await act(async () => { visibility('visible'); document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(svc.peekMeeting).toHaveBeenCalledTimes(1));
  });

  it('a person who leaves while the account is being made never knocks', async () => {
    likeAuthContext(() => true);
    let made!: () => void;
    entry.enterAsGuest.mockImplementation(() => new Promise<void>((r) => { made = r; }));
    const view = link();
    fill();
    press('Ask to join');
    await waitFor(() => expect(entry.enterAsGuest).toHaveBeenCalled()); // the link is read first (D13): the account is now being made
    view.unmount();
    await act(async () => { made(); await new Promise((r) => setTimeout(r, 20)); });
    expect(svc.askToJoin).not.toHaveBeenCalled();
  });

  it('a knock that fails after the tab was hidden reads the meeting only once it is shown', async () => {
    likeAuthContext(() => true);
    let fail!: (e: Error) => void;
    svc.askToJoin.mockImplementation(() => new Promise((_, no) => { fail = no; }));
    svc.peekMeeting.mockResolvedValue({ state: 'can_ask', conversationId: null, host: { name: 'Hana', avatarUrl: null, avatarColor: null, hasPledged: false } });
    link();
    fill();
    press('Ask to join');
    await waitFor(() => expect(svc.askToJoin).toHaveBeenCalledTimes(1));
    visibility('hidden');
    await act(async () => { fail(new Error('offline')); await new Promise((r) => setTimeout(r, 20)); });
    expect(svc.peekMeeting).not.toHaveBeenCalled();
    await act(async () => { visibility('visible'); document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(svc.peekMeeting).toHaveBeenCalledTimes(1));
  });

  it('Cancel answered after the tab was hidden: the follow-up read waits until it is shown', async () => {
    likeAuthContext(() => true);
    let done!: () => void;
    svc.cancelAsk.mockImplementation(() => new Promise<void>((r) => { done = r; }));
    svc.peekMeeting.mockResolvedValue({ state: 'can_ask', conversationId: null, host: { name: 'Hana', avatarUrl: null, avatarColor: null, hasPledged: false } });
    link();
    fill();
    press('Ask to join');
    await screen.findByText('Please wait until a meeting host brings you into the call');
    press('Cancel');
    visibility('hidden');
    await act(async () => { done(); await new Promise((r) => setTimeout(r, 20)); });
    expect(svc.peekMeeting).not.toHaveBeenCalled();
    await act(async () => { visibility('visible'); document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(svc.peekMeeting).toHaveBeenCalledTimes(1));
  });

  it('says so when the profile did not load, and a second press goes on', async () => {
    let ok = false;
    likeAuthContext(() => ok);
    link();
    fill();
    press('Ask to join');
    expect(await screen.findByTestId('door-error')).toBeTruthy();
    ok = true;
    press('Ask to join');
    expect(await screen.findByText('Please wait until a meeting host brings you into the call')).toBeTruthy();
  });
});

it('Sign in from "Host your own meetings" opens Chats, not the meeting that is over', async () => {
  render(<MemoryRouter initialEntries={[`/m/${CODE}`]}><AfterEndOffer ctx={{ held: true, call: { status: 'failed', failure: 'ended' } } as never} /><Where /></MemoryRouter>);
  press('Sign up');
  press('Sign in');
  await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/login?redirect=%2Fchats'));
});

// The live test: leaving takes a guest out of the meeting, so this tab no longer sees its running call, and that read as "ended".
describe('a guest who pressed Leave', () => {
  const after = (held: boolean, lost: boolean) => fakeCtx({
    held, screenOpen: true, conversationId: null, closeLeft: vi.fn(), rejoin: vi.fn(), call: fakeCall({ status: 'idle' }),
    left: { conversationId: 'c1', muted: false, cameraOn: false, directCallId: null, lost, ended: true },
  } as never);
  it.each([
    ['a guest who left', true, false, 'You left the meeting', true],
    ['a guest whose connection was lost', true, true, 'This meeting has ended.', false],
    ['a registered person', false, false, 'This meeting has ended.', false],
  ] as const)('%s, with no running call in sight', (_who, held, lost, words, rejoin) => {
    svc.leaveMeeting.mockResolvedValue(undefined);
    const ctx = after(held, lost);
    const model = screenModel(ctx, [{ conversationId: 'c1', kind: 'circle', title: 'Garden plans' } as never], 0)!;
    expect(model.message).toBe(words);
    render(<MemoryRouter initialEntries={[`/m/${CODE}`]}><AfterLeaveActions ctx={ctx} model={model} goToChat={vi.fn()} /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: 'Rejoin' }) !== null).toBe(rejoin);
  });
});

describe('the after-call offer', () => {
  const offer = () => render(<MemoryRouter initialEntries={[`/m/${CODE}`]}><AfterEndOffer ctx={{ held: true, call: { status: 'failed', failure: 'ended' } } as never} /><Where /></MemoryRouter>);

  it('a sign-out that throws keeps the person here with a message, and a second press goes on', async () => {
    const signOut = vi.fn().mockRejectedValueOnce(new Error('lock')).mockResolvedValue(undefined);
    auth.use = () => ({ ...signedOut, signOut });
    offer();
    press('Sign up');
    press('Sign in');
    expect((await screen.findByRole('alert')).textContent).toBe("We couldn't do that. Please try again.");
    expect(screen.getByTestId('where').textContent).toBe(`/m/${CODE}`);
    press('Sign in');
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/login?redirect=%2Fchats'));
  });

  it('"Sign up to continue": both buttons wait while signing out, and a failure is gone once Sign up is opened', async () => {
    let fail!: (e: Error) => void;
    const signOut = vi.fn(() => new Promise<undefined>((_, no) => { fail = no; }));
    auth.use = () => ({ ...signedOut, signOut });
    render(<MemoryRouter initialEntries={['/events']}><SignUpToContinue /></MemoryRouter>);
    press('Sign in');
    for (const name of ['Sign in', 'Sign up']) expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled, name).toBe(true);
    await act(async () => fail(new Error('lock')));
    expect(screen.getByRole('alert')).toBeTruthy();
    press('Sign up');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('opened, it adds no second filled button under OK', () => {
    offer();
    press('Sign up');
    const filled = buttonVariants({ variant: 'default' }).split(' ').filter((c) => c.startsWith('bg-') && !buttonVariants({ variant: 'outline' }).split(' ').includes(c));
    expect(filled.length).toBeGreaterThan(0);
    for (const b of screen.getAllByRole('button')) expect(filled.filter((c) => b.classList.contains(c)), b.textContent ?? '').toEqual([]);
  });
});

it('every function the door migration opens to signed-out people is on the grant allowlist', () => {
  const sql = readFileSync('supabase/migrations/20261215150933_p1809_meeting_door_host.sql', 'utf8');
  const open = [...sql.matchAll(/^GRANT EXECUTE ON FUNCTION public\.(\S+) TO [^;]*\banon\b/gm)].map((m) => m[1]);
  expect(open).toEqual(['circle_door(text)']);
  const listed = readFileSync('scripts/anon-execute-allowlist.txt', 'utf8').split('\n').filter((l) => !l.startsWith('#')).map((l) => l.replace(/\s+#.*$/, '').trim());
  expect(listed).toEqual(expect.arrayContaining(open));
});
