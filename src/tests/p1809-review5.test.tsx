/** P1809, review round 5 and the live test after it: hidden tabs, a dead link's camera, a lost camera, Sign in after the call, a guest whose profile did not load. */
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
const entry = vi.hoisted(() => ({ enterAsGuest: vi.fn() }));
vi.mock('@/app/data/guest-account', async (orig) => ({ ...(await orig<object>()), ...entry }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => ({ start: vi.fn(async () => undefined), screenOpen: false }) }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { AfterEndOffer } from '@/app/components/calls/AfterLeaveActions';

const stop = vi.fn();
const ended: Array<() => void> = [];
const track = { stop, addEventListener: (_: string, fn: () => void) => ended.push(fn) };
const signedOut = { user: null, session: null, isLoading: false, sessionChecked: true, signOut: vi.fn(async () => undefined), refreshProfile: vi.fn(async () => undefined) };
const Where = () => { const l = useLocation(); return <div data-testid="where">{l.pathname + l.search}</div>; };
const link = () => render(
  <MemoryRouter initialEntries={[`/m/${CODE}`]}>
    <Routes><Route path="/m/:code" element={<MeetingLinkPage />} /><Route path="*" element={<Where />} /></Routes>
  </MemoryRouter>,
);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const visibility = (v: string) => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });

beforeEach(() => {
  vi.clearAllMocks();
  ended.length = 0;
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
    expect(stop).toHaveBeenCalledTimes(1);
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
    fireEvent.click(screen.getByRole('checkbox'));
  };

  // As AuthContext: refreshProfile belongs to the render it came from, and does nothing for a render with nobody signed in.
  const likeAuthContext = (loads: () => boolean) => {
    let now = { session: null as unknown, user: null as unknown };
    const subs = new Set<() => void>();
    const set = (next: Partial<typeof now>) => { now = { ...now, ...next }; act(() => subs.forEach((fn) => fn())); };
    auth.use = function useFakeAuth() {
      const seen = useSyncExternalStore((fn) => { subs.add(fn); return () => subs.delete(fn); }, () => now);
      return { ...signedOut, ...seen, refreshProfile: async () => { if (seen.session && loads()) set({ user: { id: 'held-1', name: 'Gina' } }); } };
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
