/**
 * P1796: the floating call window: who it shows, what it draws, how it opens and closes, and the style mirror.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallTile } from '@/lib/calls/call-config';
import type { UseCall } from '@/lib/calls/use-call';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { EMPTY_SPEAKER_MEMORY, pickShownTile, rememberSpeakers, type SpeakerMemory } from '@/app/components/calls/floating-window-model';
import { openFloatingWindow, useFloatingWindowAvailable } from '@/app/components/calls/floating-window-store';
import { awaitReturnToTab, mirrorStyles, RETURN_GRACE_MS } from '@/app/components/calls/use-floating-window';
import CallFloatingWindow, { FloatingCallView } from '@/app/components/calls/CallFloatingWindow';
import { fakeCall } from './helpers/p1711-call-fakes';

afterEach(cleanup);

function tile(identity: string, over: Partial<CallTile> = {}): CallTile {
  return { identity, name: identity, isLocal: false, isSpeaking: false, micMuted: false, video: null, ...over };
}

/** Feeds snapshots in order, as the window does across renders. */
function fold(steps: Array<{ tiles: CallTile[]; now: number }>): SpeakerMemory {
  let m: SpeakerMemory = EMPTY_SPEAKER_MEMORY;
  for (const s of steps) m = rememberSpeakers(m, s.tiles, s.now);
  return m;
}

describe('P1796 pickShownTile', () => {
  it('no remote tiles: null', () => {
    expect(pickShownTile([], EMPTY_SPEAKER_MEMORY)).toBeNull();
    expect(pickShownTile([tile('me', { isLocal: true })], EMPTY_SPEAKER_MEMORY)).toBeNull();
  });

  it('never the local tile, even while local is speaking', () => {
    const tiles = [tile('me', { isLocal: true, isSpeaking: true }), tile('a')];
    const m = rememberSpeakers(EMPTY_SPEAKER_MEMORY, tiles, 1);
    expect(pickShownTile(tiles, m)?.identity).toBe('a');
  });

  it('a remote speaking now wins over a more recent past speaker', () => {
    const past = [tile('a', { isSpeaking: true }), tile('b')];
    const now = [tile('a'), tile('b', { isSpeaking: true })];
    const m = fold([{ tiles: past, now: 10 }, { tiles: now, now: 20 }]);
    expect(pickShownTile(now, m)?.identity).toBe('b');
  });

  it('otherwise the most recent speaker', () => {
    const quiet = [tile('a'), tile('b'), tile('c')];
    const m = fold([
      { tiles: [tile('a', { isSpeaking: true }), tile('b'), tile('c')], now: 10 },
      { tiles: [tile('a'), tile('b', { isSpeaking: true }), tile('c')], now: 20 },
      { tiles: quiet, now: 30 },
    ]);
    expect(pickShownTile(quiet, m)?.identity).toBe('b');
  });

  it('nobody spoke: the earliest joined', () => {
    const first = [tile('early')];
    const both = [tile('early'), tile('late')];
    const m = fold([{ tiles: first, now: 1 }, { tiles: both, now: 2 }]);
    expect(pickShownTile([tile('late'), tile('early')], m)?.identity).toBe('early');
  });

  it('shown speaker leaves: next most recent speaker, else the earliest joined', () => {
    const all = [tile('a'), tile('b'), tile('c')];
    const m = fold([
      { tiles: all, now: 1 },
      { tiles: [tile('a', { isSpeaking: true }), tile('b'), tile('c')], now: 10 },
      { tiles: [tile('a'), tile('b', { isSpeaking: true }), tile('c')], now: 20 },
      { tiles: all, now: 30 },
    ]);
    expect(pickShownTile(all, m)?.identity).toBe('b');
    expect(pickShownTile([tile('a'), tile('c')], m)?.identity).toBe('a');
    const m2 = fold([{ tiles: all, now: 1 }, { tiles: [tile('b', { isSpeaking: true }), tile('a'), tile('c')], now: 5 }]);
    expect(pickShownTile([tile('a'), tile('c')], m2)?.identity).toBe('a');
  });
});

function view(over: Partial<UseCall> = {}, props: { onEnd?: () => void; notice?: string | null; direct?: boolean } = {}) {
  const call = fakeCall({ status: 'in-call', sharing: false, sharePending: false, toggleShare: vi.fn(), ...over } as Partial<UseCall>);
  const onEnd = props.onEnd ?? vi.fn();
  render(<FloatingCallView call={call} direct={props.direct} onEnd={onEnd} shown={pickShownTile(call.tiles, EMPTY_SPEAKER_MEMORY)} notice={props.notice} />);
  return { call, onEnd };
}

describe('P1796 FloatingCallView', () => {
  it('alone: Waiting for others to join', () => {
    view({ tiles: [tile('me', { isLocal: true })] });
    expect(screen.getByText(CALL_SCREEN_COPY.waitingForOthers)).toBeTruthy();
  });

  // P1793 (review round 10): the other person left or dropped: the call screen's line, not the waiting line.
  it("alone after the other went: the stayer's line in place of the waiting line", () => {
    view({ tiles: [tile('me', { isLocal: true })] }, { notice: "Ada left the call. You're the only one here." });
    expect(screen.getByTestId('floating-call-waiting').textContent).toBe("Ada left the call. You're the only one here.");
    expect(screen.queryByText(CALL_SCREEN_COPY.waitingForOthers)).toBeNull();
  });
  // New (P1920, review round 4): while the host holds a one-on-one departure it passes an empty notice: no waiting line.
  it('alone while a departure is held (empty notice): no waiting line and no other line', () => {
    view({ tiles: [tile('me', { isLocal: true })] }, { notice: '' });
    expect(screen.getByTestId('floating-call-waiting').textContent).toBe('');
    expect(screen.queryByText(CALL_SCREEN_COPY.waitingForOthers)).toBeNull();
  });

  it('remote camera off: name and initial', () => {
    view({ tiles: [tile('u1', { name: 'ada' })] });
    expect(screen.getByTestId('floating-call-person').textContent).toContain('A');
    expect(screen.getAllByText('ada').length).toBeGreaterThan(0);
  });

  it('Mute hidden when the mic is lost', () => {
    view({ micLost: true, tiles: [tile('u1')] });
    expect(screen.queryByTestId('floating-call-mute')).toBeNull();
  });

  it('Mute press calls toggleMute', () => {
    const { call } = view({ tiles: [tile('u1')] });
    fireEvent.click(screen.getByTestId('floating-call-mute'));
    expect(call.toggleMute).toHaveBeenCalledTimes(1);
  });

  it('share works both ways (founder 2026-12-08): Share screen when allowed, Stop sharing while sharing; press calls toggleShare', () => {
    const { call: idle } = view({ sharing: false, canShare: true, tiles: [tile('u1')] });
    const start = screen.getByTestId('floating-call-share');
    expect(start.getAttribute('aria-label')).toBe(ROOM_CALL_COPY.shareScreen);
    fireEvent.click(start);
    expect(idle.toggleShare).toHaveBeenCalledTimes(1);
    cleanup();
    view({ sharing: false, canShare: true, sharePending: true, tiles: [tile('u1')] });
    expect(screen.getByTestId('floating-call-share').getAttribute('aria-label')).toBe(ROOM_CALL_COPY.shareStarting);
    expect(screen.getByTestId('floating-call-share').getAttribute('aria-busy')).toBe('true');
    cleanup();
    const { call } = view({ sharing: true, canShare: true, tiles: [tile('u1')] });
    const stop = screen.getByTestId('floating-call-share');
    expect(stop.getAttribute('aria-label')).toBe(ROOM_CALL_COPY.stopSharing);
    fireEvent.click(stop);
    expect(call.toggleShare).toHaveBeenCalledTimes(1);
  });

  it('no share button where the call page offers none (cannot share, not sharing)', () => {
    view({ sharing: false, canShare: false, tiles: [tile('u1')] });
    expect(screen.queryByTestId('floating-call-share')).toBeNull();
  });

  it('camera button (founder 2026-12-08): the call page labels and busy state; press calls toggleCamera', () => {
    const { call } = view({ cameraOn: false, tiles: [tile('u1')] });
    const b = screen.getByTestId('floating-call-camera');
    expect(b.getAttribute('aria-label')).toBe(ROOM_CALL_COPY.turnCameraOn);
    fireEvent.click(b);
    expect(call.toggleCamera).toHaveBeenCalledTimes(1);
    cleanup();
    view({ cameraOn: true, tiles: [tile('u1')] });
    expect(screen.getByTestId('floating-call-camera').getAttribute('aria-label')).toBe(ROOM_CALL_COPY.turnCameraOff);
    cleanup();
    view({ cameraOn: false, cameraPending: true, tiles: [tile('u1')] });
    expect(screen.getByTestId('floating-call-camera').getAttribute('aria-label')).toBe(ROOM_CALL_COPY.cameraStarting);
    expect(screen.getByTestId('floating-call-camera').getAttribute('aria-busy')).toBe('true');
  });

  it('self-view (founder 2026-12-08): own camera small and mirrored while on, alone too; none with the camera off', () => {
    const own = { attach: vi.fn(), detach: vi.fn() } as unknown as NonNullable<CallTile['video']>;
    const other = { attach: vi.fn(), detach: vi.fn() } as unknown as NonNullable<CallTile['video']>;
    view({ tiles: [tile('me', { isLocal: true, video: own }), tile('u1', { video: other })] });
    const selfView = screen.getByTestId('floating-call-self-view');
    expect(selfView.querySelector('video')?.className).toContain('-scale-x-100');
    expect(own.attach).toHaveBeenCalledTimes(1);
    expect(other.attach).toHaveBeenCalledTimes(1);
    // The other person's video fills the stage: nothing centred to keep clear of the self-view.
    expect(screen.getByTestId('floating-call-stage').className).not.toContain('pb-[18vw]');
    cleanup();
    view({ tiles: [tile('me', { isLocal: true, video: own })] });
    expect(screen.getByTestId('floating-call-self-view')).toBeTruthy();
    expect(screen.getByText(CALL_SCREEN_COPY.waitingForOthers)).toBeTruthy();
    // The waiting line sits above the self-view, never under it.
    expect(screen.getByTestId('floating-call-stage').className).toContain('pb-[18vw]');
    cleanup();
    view({ tiles: [tile('me', { isLocal: true }), tile('u1')] });
    expect(screen.queryByTestId('floating-call-self-view')).toBeNull();
  });

  it('no ⋮ menu (founder 2026-12-08): exactly the four call buttons', () => {
    view({ canShare: true, tiles: [tile('u1')] });
    const buttons = Array.from(screen.getByTestId('floating-call-window').querySelectorAll('button')).map((b) => b.getAttribute('data-testid'));
    expect(buttons).toEqual(['floating-call-mute', 'floating-call-camera', 'floating-call-share', 'floating-call-end']);
  });

  // Test changed (P1920 D1): the end button is End call in a one-on-one and Leave otherwise (group, event, meeting).
  it('end button: Leave when not a one-on-one; press calls onEnd', () => {
    const { onEnd } = view({ tiles: [tile('u1')] });
    const b = screen.getByTestId('floating-call-end');
    expect(b.getAttribute('aria-label')).toBe('Leave');
    fireEvent.click(b);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
  it('P1920 D1: end button is End call in a one-on-one; press calls onEnd', () => {
    const { onEnd } = view({ tiles: [tile('u1')] }, { direct: true });
    const b = screen.getByTestId('floating-call-end');
    expect(b.getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.endCall);
    expect(CALL_SCREEN_COPY.endCall).toBe('End call');
    fireEvent.click(b);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });
  it('P1920 D1: an explicit direct={false} (group, event, meeting) stays Leave', () => {
    view({ tiles: [tile('u1')] }, { direct: false });
    expect(screen.getByTestId('floating-call-end').getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.leave);
  });

  it('leaving: end button is busy', () => {
    view({ status: 'leaving', tiles: [tile('u1')] });
    expect(screen.getByTestId('floating-call-end').getAttribute('aria-busy')).toBe('true');
  });
});

interface FakeWin {
  document: Document;
  focus: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
  fire(type: string): void;
}

function makeWin(): FakeWin {
  const handlers = new Map<string, Array<() => void>>();
  const w: FakeWin = {
    document: document.implementation.createHTMLDocument('pip'),
    focus: vi.fn(),
    close: vi.fn(),
    addEventListener: vi.fn((type: string, fn: () => void) => {
      handlers.set(type, [...(handlers.get(type) ?? []), fn]);
    }),
    fire: (type) => { for (const fn of handlers.get(type) ?? []) fn(); },
  };
  return w;
}

function Probe() {
  return <span data-testid="avail">{String(useFloatingWindowAvailable())}</span>;
}

describe('P1796 floating window lifecycle', () => {
  let setActionHandler: ReturnType<typeof vi.fn>;
  let requestWindow: ReturnType<typeof vi.fn>;
  let win: FakeWin;
  const original = Object.getOwnPropertyDescriptor(navigator, 'mediaSession');

  beforeEach(() => {
    win = makeWin();
    setActionHandler = vi.fn();
    requestWindow = vi.fn().mockResolvedValue(win);
    Object.defineProperty(navigator, 'mediaSession', { value: { setActionHandler }, configurable: true });
    (window as unknown as Record<string, unknown>).documentPictureInPicture = { window: null, requestWindow };
  });

  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).documentPictureInPicture;
    if (original) Object.defineProperty(navigator, 'mediaSession', original);
    else delete (navigator as unknown as Record<string, unknown>).mediaSession;
  });

  const mount = () => {
    const call = fakeCall({ status: 'in-call', tiles: [tile('u1', { name: 'ada' })] });
    return render(<><Probe /><CallFloatingWindow call={call} onEnd={vi.fn()} /></>);
  };
  const lastHandler = () => setActionHandler.mock.calls.at(-1)?.[1];

  it('mount registers the enterpictureinpicture handler and makes the window available', () => {
    mount();
    expect(setActionHandler).toHaveBeenCalledWith('enterpictureinpicture', expect.any(Function));
    expect(screen.getByTestId('avail').textContent).toBe('true');
  });

  it('open renders the view into the window; a second open focuses instead', async () => {
    mount();
    await act(async () => { openFloatingWindow(); });
    await waitFor(() => expect(win.document.body.querySelector('[data-testid="floating-call-window"]')).not.toBeNull());
    expect(requestWindow).toHaveBeenCalledTimes(1);
    await act(async () => { openFloatingWindow(); });
    expect(requestWindow).toHaveBeenCalledTimes(1);
    expect(win.focus).toHaveBeenCalled();
  });

  const setVisibility = (state: DocumentVisibilityState) =>
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  const afterGrace = () => act(async () => { await new Promise((r) => setTimeout(r, RETURN_GRACE_MS + 50)); });
  const pageHide = async () => {
    await waitFor(() => expect(win.addEventListener).toHaveBeenCalledWith('pagehide', expect.any(Function), expect.anything()));
    act(() => win.fire('pagehide'));
  };

  it('a Pop out window the person closes is their no, even with the call tab at the front; Pop out re-registers and reopens', async () => {
    mount();
    await act(async () => { openFloatingWindow(); });
    setVisibility('visible');
    await pageHide();
    expect(lastHandler()).toBeNull();
    const next = makeWin();
    requestWindow.mockResolvedValue(next);
    await act(async () => { openFloatingWindow(); });
    expect(lastHandler()).toEqual(expect.any(Function));
    expect(requestWindow).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(next.document.body.querySelector('[data-testid="floating-call-window"]')).not.toBeNull());
  });

  it('a window Chrome opened on a tab switch, closed while the call tab stays in the background: the no lands after the grace', async () => {
    mount();
    setVisibility('hidden');
    try {
      await act(async () => { (lastHandler() as () => void)(); });
      await pageHide();
      expect(lastHandler()).toEqual(expect.any(Function));
      await afterGrace();
      expect(lastHandler()).toBeNull();
    } finally {
      setVisibility('visible');
    }
  });

  it('a window Chrome opened, closed as the person comes back to the call tab: the handler stays', async () => {
    mount();
    setVisibility('hidden');
    await act(async () => { (lastHandler() as () => void)(); });
    setVisibility('visible');
    await pageHide();
    await afterGrace();
    expect(lastHandler()).toEqual(expect.any(Function));
  });

  it('unmount closes the open window and sets the handler to null', async () => {
    const { unmount } = mount();
    await act(async () => { openFloatingWindow(); });
    await waitFor(() => expect(win.document.body.querySelector('[data-testid="floating-call-window"]')).not.toBeNull());
    unmount();
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(lastHandler()).toBeNull();
  });

  it('who spoke last survives closing and reopening the window', async () => {
    const call = (tiles: CallTile[]) => fakeCall({ status: 'in-call', tiles });
    const quiet = [tile('a'), tile('b'), tile('c')];
    const { rerender } = render(<CallFloatingWindow call={call(quiet)} onEnd={vi.fn()} />);
    rerender(<CallFloatingWindow call={call([tile('a'), tile('b', { isSpeaking: true }), tile('c')])} onEnd={vi.fn()} />);
    rerender(<CallFloatingWindow call={call(quiet)} onEnd={vi.fn()} />);
    await act(async () => { openFloatingWindow(); });
    await waitFor(() => expect(win.document.body.textContent).toContain('b'));
    act(() => win.fire('pagehide'));
    const next = makeWin();
    requestWindow.mockResolvedValue(next);
    await act(async () => { openFloatingWindow(); });
    await waitFor(() => expect(next.document.querySelector('[data-testid="floating-call-person"]')?.textContent).toContain('b'));
  });

  it('a refused request throws nothing and renders nothing', async () => {
    requestWindow.mockRejectedValue(new Error('not allowed'));
    mount();
    await act(async () => { openFloatingWindow(); });
    expect(requestWindow).toHaveBeenCalledTimes(1);
    expect(win.document.body.children.length).toBe(0);
  });
});

describe('P1796 mirrorStyles', () => {
  it('copies a style from the head and the root class', () => {
    const from = document.implementation.createHTMLDocument('from');
    const to = document.implementation.createHTMLDocument('to');
    const s = from.createElement('style');
    s.textContent = '.x{color:red}';
    from.head.appendChild(s);
    from.documentElement.className = 'dark theme-x';
    const stop = mirrorStyles(from, to);
    expect(to.head.querySelector('style')?.textContent).toBe('.x{color:red}');
    expect(to.documentElement.className).toBe('dark theme-x');
    stop();
  });
});

describe('P1796 name shows once', () => {
  it('camera off: the name is under the initial only; camera on: only the corner label', () => {
    const off = tile('u1', { name: 'ada' });
    const { unmount } = render(<FloatingCallView call={fakeCall({ status: 'in-call', tiles: [off] })} onEnd={vi.fn()} shown={off} />);
    expect(screen.getAllByText('ada')).toHaveLength(1);
    expect(screen.queryByTestId('floating-call-name')).toBeNull();
    unmount();
    const video = { attach: vi.fn(), detach: vi.fn() } as unknown as NonNullable<CallTile['video']>;
    const on = tile('u1', { name: 'ada', video });
    render(<FloatingCallView call={fakeCall({ status: 'in-call', tiles: [on] })} onEnd={vi.fn()} shown={on} />);
    expect(screen.getAllByText('ada')).toHaveLength(1);
    expect(screen.getByTestId('floating-call-name').textContent).toBe('ada');
    expect(video.attach).toHaveBeenCalled();
  });
});

describe('P1796 mirrorStyles keeps in step', () => {
  it('a style added, changed in place, or removed later is mirrored', async () => {
    const from = document.implementation.createHTMLDocument('from');
    const to = document.implementation.createHTMLDocument('to');
    const stop = mirrorStyles(from, to);
    const s = from.createElement('style');
    s.textContent = '.a{}';
    from.head.appendChild(s);
    await waitFor(() => expect(to.head.querySelector('style')?.textContent).toBe('.a{}'));
    s.textContent = '.b{}';
    await waitFor(() => expect([...to.head.querySelectorAll('style')].map((n) => n.textContent)).toEqual(['.b{}']));
    s.remove();
    await waitFor(() => expect(to.head.querySelectorAll('style')).toHaveLength(0));
    stop();
  });
});

describe('P1796 mirrorStyles links and order', () => {
  it('a copied stylesheet link carries the page\'s resolved address; a changed style keeps its place', async () => {
    const from = document.implementation.createHTMLDocument('from');
    const base = from.createElement('base');
    base.href = 'https://app.example.test/chats/';
    from.head.appendChild(base);
    const link = from.createElement('link');
    link.rel = 'stylesheet';
    link.setAttribute('href', '/assets/index-abc.css');
    const first = from.createElement('style');
    first.textContent = '.one{}';
    const second = from.createElement('style');
    second.textContent = '.two{}';
    from.head.append(link, first, second);
    const to = document.implementation.createHTMLDocument('to');
    const stop = mirrorStyles(from, to);
    expect((to.head.querySelector('link') as HTMLLinkElement).href).toBe('https://app.example.test/assets/index-abc.css');
    first.textContent = '.uno{}';
    await waitFor(() => expect([...to.head.querySelectorAll('style')].map((n) => n.textContent)).toEqual(['.uno{}', '.two{}']));
    stop();
  });
});

describe('P1796 the window code stays out of the app shell', () => {
  const src = (rel: string) => readFileSync(resolve(__dirname, '..', rel), 'utf8');
  it('only the host reaches the window code, and only by a lazy import', () => {
    for (const rel of ['app/contexts/chat-layer.tsx', 'app/components/calls/CallScreen.tsx', 'app/components/calls/floating-window-store.ts', 'app/components/calls/CallFloatingWindowHost.tsx']) {
      const text = src(rel);
      expect(text, rel).not.toMatch(/^\s*import(?!\s+type\s)[^;]*from\s*['"][^'"]*(CallFloatingWindow|use-floating-window|floating-window-model)['"]/m);
    }
    expect(src('app/components/calls/CallFloatingWindowHost.tsx')).toContain("lazy(() => import('./CallFloatingWindow'))");
  });
});

describe('P1796 mirrorStyles across the document', () => {
  it('a style added later inside a wrapper in the body reaches the window; the body has no margin', async () => {
    const from = document.implementation.createHTMLDocument('from');
    const to = document.implementation.createHTMLDocument('to');
    const stop = mirrorStyles(from, to);
    expect(to.body.getAttribute('style')).toContain('margin:0');
    const wrap = from.createElement('div');
    wrap.innerHTML = '<style>.late{}</style>';
    from.body.appendChild(wrap);
    await waitFor(() => expect(to.head.querySelector('style')?.textContent).toBe('.late{}'));
    stop();
  });
});

describe('P1796 awaitReturnToTab', () => {
  const setVisibility = (state: DocumentVisibilityState) =>
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('the call tab already at the front: never a no', () => {
    setVisibility('visible');
    const no = vi.fn();
    awaitReturnToTab(no);
    vi.advanceTimersByTime(RETURN_GRACE_MS * 2);
    expect(no).not.toHaveBeenCalled();
  });

  it('still in the background after the grace: a no', () => {
    setVisibility('hidden');
    const no = vi.fn();
    awaitReturnToTab(no);
    vi.advanceTimersByTime(RETURN_GRACE_MS - 1);
    expect(no).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(no).toHaveBeenCalledTimes(1);
  });

  it('the call tab comes to the front within the grace: not a no', () => {
    setVisibility('hidden');
    const no = vi.fn();
    awaitReturnToTab(no);
    vi.advanceTimersByTime(RETURN_GRACE_MS / 2);
    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(RETURN_GRACE_MS);
    expect(no).not.toHaveBeenCalled();
  });

  it('stopped (the call ended, or the window opened again): no later no', () => {
    setVisibility('hidden');
    const no = vi.fn();
    const stop = awaitReturnToTab(no);
    stop();
    vi.advanceTimersByTime(RETURN_GRACE_MS * 2);
    expect(no).not.toHaveBeenCalled();
  });
});
