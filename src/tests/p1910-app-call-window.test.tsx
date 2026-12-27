/**
 * P1910, the page's half: the call in the Android app's small floating window, the camera while the app is away, the ring
 * while it floats, and the phone's status bar while the controls are hidden. The app is a fake Capacitor shell; the call
 * context is a fake too (helpers/p1711-call-fakes). What Android itself does is proven on the phone, not here.
 */
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { CallTile } from '@/lib/calls/call-config';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown }, startTone: vi.fn(), stopTone: vi.fn(),
  capture: { barVisible: false }, warn: { value: false },
}));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => h.ctx.value }));
vi.mock('@/app/contexts/room-capture-context', async (orig) => ({ ...(await orig<object>()), useRoomCapture: () => h.capture }));
vi.mock('@/app/components/session/capture-status', async (orig) => ({ ...(await orig<object>()), useCaptureStatus: () => ({ text: '', warn: h.warn.value, kind: 'running' }) }));
vi.mock('@/lib/calls/call-sounds', () => ({ startTone: h.startTone }));
vi.mock('@/lib/calls/call-notify', () => ({ showCallNotice: vi.fn(), closeCallNotice: vi.fn() }));

import { AppCallWindow } from '@/app/components/calls/AppCallWindow';
import { appCallWindow } from '@/app/components/calls/app-call-window-model';
import { EMPTY_SPEAKER_MEMORY, rememberSpeakers } from '@/app/components/calls/floating-window-model';
import { useAppStatusBar } from '@/app/components/calls/room/use-app-status-bar';
import { useCameraOffWhileAway } from '@/app/components/calls/use-camera-off-while-away';
import { usePageVisible } from '@/app/pages/chat/chat-hooks';
import { useRingSignals } from '@/app/contexts/use-ring-signals';
import { __resetStoreAppForTests } from '@/lib/store-app';
import { appFloating, watchAppFloating } from '@/lib/store-app-call-view';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const track = () => ({ attach: vi.fn((el: HTMLElement) => el), detach: vi.fn(() => []) });
const tile = (identity: string, over: object = {}) => ({ identity, name: identity, isLocal: false, isSpeaking: false, micMuted: false, video: null, ...over }) as unknown as CallTile;
const me = (over: object = {}) => tile('Me', { isLocal: true, ...over });

type Handler = (d: { floating?: boolean }) => void;
let heard: Map<string, Set<Handler>>;
const tell = (event: string, d: { floating?: boolean } = {}) => act(() => heard.get(event)?.forEach((fn) => fn(d)));

/** The app build with P1910; `without` drops requests, as an older build. */
function installApp(without: string[] = []) {
  heard = new Map();
  const shell: Record<string, unknown> = {
    setCallFloat: vi.fn(async () => ({ canFloat: true })),
    setStatusBar: vi.fn(async () => undefined),
    addListener: vi.fn(async (event: string, fn: Handler) => {
      if (!heard.has(event)) heard.set(event, new Set());
      heard.get(event)!.add(fn);
      return { remove: () => { heard.get(event)!.delete(fn); } };
    }),
  };
  for (const name of without) shell[name] = undefined;
  (window as unknown as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: shell } };
  __resetStoreAppForTests();
  return shell as { setCallFloat: ReturnType<typeof vi.fn>; setStatusBar: ReturnType<typeof vi.fn> };
}
function noApp() {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  sessionStorage.clear();
  __resetStoreAppForTests();
}
let visibility: DocumentVisibilityState = 'visible';
const setPage = (v: DocumentVisibilityState) => act(() => { visibility = v; document.dispatchEvent(new Event('visibilitychange')); });

const inCall = (tiles: CallTile[], call: object = {}, over: Partial<CallContextValue> = {}) =>
  fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'in-call', tiles, share: null, ...call } as never), ...over });
const settle = () => act(async () => { await Promise.resolve(); });
async function show(ctx: CallContextValue) {
  h.ctx.value = ctx;
  const view = render(<AppCallWindow />);
  await settle();
  return { ...view, become: async (next: CallContextValue) => { h.ctx.value = next; view.rerender(<AppCallWindow />); await settle(); } };
}
const small = () => screen.queryByTestId('app-call-window');

beforeEach(() => {
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  h.capture.barVisible = false;
  h.warn.value = false;
  h.startTone.mockReset().mockReturnValue(h.stopTone);
  h.stopTone.mockReset();
});
afterEach(() => { cleanup(); noApp(); vi.restoreAllMocks(); });

describe('which call may float, and what the small window shows', () => {
  const win = (tiles: CallTile[], over: object = {}, floating = false) =>
    appCallWindow({ status: 'in-call', tiles, share: null, ...over } as never, rememberSpeakers(EMPTY_SPEAKER_MEMORY, tiles, 1), floating);
  const cam = { video: track() };

  it.each([
    ['both cameras off', {}, {}],
    ['only mine on', cam, {}],
    ['only theirs on', {}, cam],
    ['both on', cam, cam],
  ])('a connected call with somebody else in it may float: %s (P1941)', (_, mine, theirs) => {
    const shown = win([me(mine), tile('Ann', theirs)]);
    expect(shown.mayFloat).toBe(true);
    expect(shown.person?.identity).toBe('Ann');
  });

  it('needs a connected call and somebody else', () => {
    expect(win([me()]).mayFloat).toBe(false);
    expect(win([me(cam)]).mayFloat).toBe(false);
    for (const status of ['idle', 'joining', 'leaving', 'failed']) {
      expect(win([me(), tile('Ann')], { status }).mayFloat).toBe(false);
      expect(win([me(), tile('Ann', cam)], { status }).mayFloat).toBe(false);
    }
    expect(win([me(), tile('Ann', cam)], { status: 'reconnecting' }).mayFloat).toBe(true);
    expect(win([me(), tile('Ann')], { status: 'reconnecting' }).mayFloat).toBe(true);
  });

  it('stays while it floats, also with every camera off or everybody gone, and not after the call', () => {
    expect(win([me(), tile('Ann')], {}, true).mayFloat).toBe(true);
    expect(win([me()], {}, true)).toEqual({ mayFloat: true, share: null, person: null });
    expect(win([me()], { status: 'leaving' }, true).mayFloat).toBe(false);
  });

  it('shows a camera before a person without one, the speaker among cameras, and never you', () => {
    const talking = tile('Ann', { isSpeaking: true });
    expect(win([me(cam), talking, tile('Ben', cam)]).person?.identity).toBe('Ben');
    expect(win([me(cam), tile('Ann', cam), tile('Ben', { ...cam, isSpeaking: true })]).person?.identity).toBe('Ben');
    expect(win([me(cam), tile('Ann'), tile('Ben', { isSpeaking: true })]).person?.identity).toBe('Ben');
  });

  it('shows someone else\'s screen first, never your own and never one without a picture yet', () => {
    const share = (over: object) => ({ share: { identity: 'Ann', name: 'Ann', isLocal: false, video: track(), ...over } });
    expect(win([me(), tile('Ann')], share({})).share?.identity).toBe('Ann');
    expect(win([me(), tile('Ann')], share({})).mayFloat).toBe(true);
    expect(win([me(), tile('Ann', cam)], share({ isLocal: true })).share).toBeNull();
    expect(win([me(), tile('Ann')], share({ isLocal: true })).mayFloat).toBe(true);
    expect(win([me(), tile('Ann', cam)], share({ video: null })).share).toBeNull();
  });
});

describe('what the app is told', () => {
  const ann = () => tile('Ann', { video: track() });

  it('once when a call may float, again for a shared screen without a "no" between, and "no" at the end', async () => {
    const app = installApp();
    const view = await show(inCall([me()]));
    expect(app.setCallFloat).not.toHaveBeenCalled();
    await view.become(inCall([me(), tile('Ann')])); // a voice call may float (P1941); her camera changes nothing
    expect(app.setCallFloat.mock.calls).toEqual([[{ on: true, wide: false }]]);
    const a = ann();
    await view.become(inCall([me(), a]));
    await view.become(inCall([me(), a]));
    expect(app.setCallFloat.mock.calls).toEqual([[{ on: true, wide: false }]]);
    await view.become(inCall([me(), a], { share: { identity: 'Ann', name: 'Ann', isLocal: false, video: track() } }));
    expect(app.setCallFloat.mock.calls.slice(1)).toEqual([[{ on: true, wide: true }]]);
    await view.become(inCall([], { status: 'idle' }));
    expect(app.setCallFloat.mock.calls.slice(2)).toEqual([[{ on: false, wide: false }]]);
  });

  it('nothing in an older app or a browser, and nothing is drawn there', async () => {
    installApp(['setCallFloat', 'setStatusBar']);
    await show(inCall([me(), ann()]));
    tell('callFloating', { floating: true });
    expect(small()).toBeNull();
    cleanup();
    noApp();
    await show(inCall([me(), ann()]));
    expect(small()).toBeNull();
  });
});

describe('the small window', () => {
  it('is drawn over the page while the app floats, and gone when it is back', async () => {
    installApp();
    const video = track();
    await show(inCall([me(), tile('Ann', { video })]));
    expect(small()).toBeNull();
    tell('callFloating', { floating: true });
    expect(small()!.querySelectorAll('video')).toHaveLength(1);
    expect(video.attach).toHaveBeenCalledTimes(1);
    expect(small()!.querySelector('button')).toBeNull();
    expect(small()!.parentElement).toBe(document.body);
    expect(small()!.querySelector('style')!.textContent).toContain('content-visibility: hidden');
    tell('callFloating', { floating: false });
    expect(small()).toBeNull();
    expect(video.detach).toHaveBeenCalledTimes(1);
  });

  it('puts the page back where it was scrolled', async () => {
    installApp();
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => { fn(0); return 0; });
    const y = vi.spyOn(window, 'scrollY', 'get').mockReturnValue(500);
    await show(inCall([me(), tile('Ann', { video: track() })]));
    tell('callFloating', { floating: true });
    y.mockReturnValue(0);
    tell('callFloating', { floating: false });
    expect(scrollTo).toHaveBeenLastCalledWith(0, 500);
  });

  it('shows the person without a camera, and says so when nobody else is there', async () => {
    installApp();
    const view = await show(inCall([me({ video: track() }), tile('Ann')]));
    tell('callFloating', { floating: true });
    expect(screen.getByTestId('app-call-window-person').textContent).toContain('A');
    expect(small()!.querySelector('video')).toBeNull();
    await view.become(inCall([me()]));
    expect(screen.getByTestId('app-call-window-alone').textContent).toBe('Waiting for others to join');
  });

  it('in a voice call shows their profile picture, and their video once their camera goes on (P1941)', async () => {
    installApp();
    const view = await show(inCall([me(), tile('Ann')]));
    tell('callFloating', { floating: true });
    expect(screen.getByTestId('app-call-window-person').textContent).toContain('A');
    await view.become(inCall([me(), tile('Ann', { video: track() })]));
    expect(small()!.querySelectorAll('video')).toHaveLength(1);
    expect(screen.queryByTestId('app-call-window-person')).toBeNull();
    await view.become(inCall([me(), tile('Ann')]));
    expect(small()!.querySelector('video')).toBeNull();
    expect(screen.getByTestId('app-call-window-person')).toBeTruthy();
  });

  it('keeps the signs: you muted, they muted, transcribing by you or by another, recording', async () => {
    installApp();
    const ann = (over: object = {}) => tile('Ann', { video: track(), ...over });
    const view = await show(inCall([me(), ann()]));
    tell('callFloating', { floating: true });
    expect(screen.queryByTestId('app-call-window-own-muted')).toBeNull();
    expect(screen.queryByTestId('call-tile-muted')).toBeNull();
    expect(screen.queryByTestId('app-call-window-wave')).toBeNull();
    await view.become(inCall([me(), ann({ micMuted: true })], { muted: true }, { live: { roomId: 'r', iAmRecording: false } as never }));
    expect(screen.getByTestId('app-call-window-own-muted')).toBeTruthy();
    expect(screen.getByTestId('call-tile-muted')).toBeTruthy();
    expect(screen.getByTestId('app-call-window-wave')).toBeTruthy();
    await view.become(inCall([me(), ann()], {}, { recording: { snapshot: { live: { recordingId: 'x' }, mine: { kind: 'none' } } } as never }));
    expect(screen.getByTestId('app-call-window-wave')).toBeTruthy();
    h.capture.barVisible = true;
    await view.become(inCall([me(), ann()]));
    expect(screen.getByTestId('app-call-window-wave')).toBeTruthy();
  });

  it('covers the page until Android has closed it when the call ends, without the old picture, and the app is told', async () => {
    const app = installApp();
    const view = await show(inCall([me(), tile('Ann', { video: track() })]));
    tell('callFloating', { floating: true });
    await view.become(fakeCtx({ call: fakeCall({ status: 'idle', share: null } as never) }));
    expect(small()!.querySelector('video')).toBeNull();
    expect(screen.getByTestId('app-call-window-alone').textContent).toBe('');
    expect(app.setCallFloat.mock.lastCall).toEqual([{ on: false, wide: false }]);
    tell('callFloating', { floating: false });
    expect(small()).toBeNull();
  });
});

describe('what follows the page being in front', () => {
  it('counts as away while the call floats, so nothing is read or polled for a person who is in another app', async () => {
    installApp();
    const stop = watchAppFloating();
    await settle();
    const view = renderHook(() => usePageVisible());
    expect(view.result.current).toBe(true);
    tell('callFloating', { floating: true });
    expect(view.result.current).toBe(false);
    tell('callFloating', { floating: false });
    expect(view.result.current).toBe(true);
    act(() => stop());
  });

  it('closed by its cross, the page never counts as in front until the app is back and says so', async () => {
    installApp();
    const stop = watchAppFloating();
    await settle();
    const seen: boolean[] = [];
    renderHook(() => { seen.push(usePageVisible()); });
    tell('callFloating', { floating: true });
    seen.length = 0;
    setPage('hidden'); // closed: the app says nothing (MainActivity.onPictureInPictureModeChanged)
    setPage('visible'); // the app is opened again; the page is told in the same moment (onStart)
    expect(seen).not.toContain(true);
    tell('callFloating', { floating: false });
    expect(seen.at(-1)).toBe(true);
    act(() => stop());
  });
});

describe('the camera while the app is away', () => {
  type Cam = Parameters<typeof useCameraOffWhileAway>[0];
  const camera = (first: Partial<Cam> = {}) => {
    const toggleCamera = vi.fn(async () => undefined);
    const props = (over: Partial<Cam>): Cam => ({ status: 'in-call', cameraOn: true, cameraPending: false, toggleCamera, ...over });
    const view = renderHook((p: Cam) => useCameraOffWhileAway(p), { initialProps: props(first) });
    return { toggleCamera, now: (over: Partial<Cam>) => view.rerender(props(over)) };
  };

  it('goes off when the page is hidden and on again when it is back', () => {
    installApp();
    const c = camera();
    setPage('hidden');
    expect(c.toggleCamera).toHaveBeenCalledTimes(1);
    c.now({ cameraPending: true });
    c.now({ cameraOn: false });
    setPage('visible');
    expect(c.toggleCamera).toHaveBeenCalledTimes(2);
    c.now({ cameraOn: true });
    expect(c.toggleCamera).toHaveBeenCalledTimes(2);
  });

  it('back before it is off: waits, then turns it on once', () => {
    installApp();
    const c = camera();
    setPage('hidden');
    c.now({ cameraPending: true });
    setPage('visible');
    expect(c.toggleCamera).toHaveBeenCalledTimes(1);
    c.now({ cameraOn: false });
    expect(c.toggleCamera).toHaveBeenCalledTimes(2);
  });

  it('a camera that was off stays off, and one opening as the app goes away is closed once it is open', () => {
    installApp();
    const off = camera({ cameraOn: false });
    setPage('hidden');
    setPage('visible');
    expect(off.toggleCamera).not.toHaveBeenCalled();
    cleanup();
    const opening = camera({ cameraOn: false, cameraPending: true });
    setPage('hidden');
    expect(opening.toggleCamera).not.toHaveBeenCalled();
    opening.now({ cameraOn: true });
    expect(opening.toggleCamera).toHaveBeenCalledTimes(1);
  });

  it('switched on by the person themself after coming back, it is theirs again and stays off when they switch it off', () => {
    installApp();
    const c = camera();
    setPage('hidden');
    c.now({ cameraOn: false, status: 'reconnecting' });
    setPage('visible');
    expect(c.toggleCamera).toHaveBeenCalledTimes(1);
    c.now({ cameraOn: true });
    c.now({ cameraOn: false });
    expect(c.toggleCamera).toHaveBeenCalledTimes(1);
  });

  it('is not turned on in the next call, nor touched in a browser', () => {
    installApp();
    const c = camera();
    setPage('hidden');
    c.now({ status: 'idle', cameraOn: false });
    c.now({ status: 'in-call', cameraOn: false });
    setPage('visible');
    expect(c.toggleCamera).toHaveBeenCalledTimes(1);
    cleanup();
    noApp();
    const web = camera();
    setPage('hidden');
    expect(web.toggleCamera).not.toHaveBeenCalled();
  });
});

describe('a call that rings while the window floats', () => {
  it('leaves the ringtone to the phone, and rings on the page once it is back', async () => {
    installApp();
    const stop = watchAppFloating();
    await settle();
    tell('callFloating', { floating: true });
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: vibrate });
    renderHook(() => useRingSignals({ callId: 'k1', conversationId: 'c2', callerName: 'Cy' } as never, null));
    expect(h.startTone).not.toHaveBeenCalled();
    expect(vibrate).not.toHaveBeenCalled();
    tell('callFloating', { floating: false });
    expect(h.startTone.mock.calls).toEqual([['ring']]);
    tell('callFloating', { floating: true });
    expect(h.stopTone).toHaveBeenCalledTimes(1);
    act(() => stop());
    expect(appFloating()).toBe(false);
  });
});

describe('the status bar while the controls are hidden', () => {
  it('hides and returns with them, and Back brings the controls back', async () => {
    const app = installApp();
    const back = vi.fn();
    const view = renderHook((hidden: boolean) => useAppStatusBar(hidden, back), { initialProps: false });
    expect(app.setStatusBar).not.toHaveBeenCalled();
    view.rerender(true);
    await settle();
    expect(app.setStatusBar.mock.calls).toEqual([[{ hidden: true }]]);
    tell('callBack');
    expect(back).toHaveBeenCalledTimes(1);
    view.rerender(false);
    await settle();
    expect(app.setStatusBar.mock.lastCall).toEqual([{ hidden: false }]);
    tell('callBack');
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('returns when the call screen goes, and an older app is asked nothing it does not know', async () => {
    const app = installApp();
    const view = renderHook(() => useAppStatusBar(true, vi.fn()));
    view.unmount();
    await settle();
    expect(app.setStatusBar.mock.lastCall).toEqual([{ hidden: false }]);
    installApp(['setStatusBar']);
    expect(() => renderHook(() => useAppStatusBar(true, vi.fn()))).not.toThrow();
  });
});
