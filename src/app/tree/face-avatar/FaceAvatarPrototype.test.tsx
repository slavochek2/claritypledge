import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FaceAvatarPrototype } from './FaceAvatarPrototype';
import { NEUTRAL_FRAME } from './expression';
import { createStore } from './expression-store';
import { createCtx } from './face-loop';
import type { ErrorKind, FaceAvatarState, Phase } from './use-face-avatar';

const mockHook = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('./use-face-avatar', () => ({ useFaceAvatar: () => mockHook.current }));

afterEach(cleanup);

function show(phase: Phase, error: { kind: ErrorKind; detail: string } = { kind: 'library', detail: '' }, noFace = false) {
  mockHook.current = {
    videoRef: { current: null },
    store: createStore(NEUTRAL_FRAME),
    ctxRef: { current: createCtx() },
    phase,
    error,
    stats: { readings: 0, frames: 0, ms: 0, slow: false, camera: 0 },
    noFace,
    amplify: 'off',
    light: false,
    calibration: {
      calib: 'none', count: 3, hasBaseline: false,
      start: vi.fn(), reset: vi.fn(), clear: vi.fn(), cancel: vi.fn(), cancelAndClearStatus: vi.fn(),
    },
    start: vi.fn(), stop: vi.fn(), setAmplifyLevel: vi.fn(), setLightMode: vi.fn(), setSetupKept: vi.fn(),
  } satisfies Partial<FaceAvatarState> as unknown;
  render(<FaceAvatarPrototype />);
}

describe('FaceAvatarPrototype phases', () => {
  it('idle shows the one Turn on camera button and no controls', () => {
    show('idle');
    expect(screen.getByRole('button', { name: 'Turn on camera' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn off camera' })).toBeNull();
  });

  it('loading shows Starting the camera… as a busy control', () => {
    show('loading');
    const button = screen.getByRole('button', { name: 'Starting the camera…' });
    expect(button.getAttribute('aria-busy')).toBe('true');
  });

  it('running shows the controls and Turn off camera', () => {
    show('running');
    expect(screen.getByRole('button', { name: 'Turn off camera' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pull faces for 20 seconds' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Calibrate resting face' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Turn on camera' })).toBeNull();
  });

  it.each([['Movement test', 'Movement test'], ['Pull faces for 20 seconds', 'Pull faces for 20 seconds'], ['Record test takes', 'Test takes']])('opening %s ends a running calibration first', (name, heading) => {
    show('running');
    const { calibration } = mockHook.current as { calibration: { cancel: () => void } };
    expect(calibration.cancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name }));
    expect(calibration.cancel).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: heading })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Turn off camera' })).toBeNull();
  });

  it('says in the avatar\'s own box that nobody is in view, only while the camera runs', () => {
    show('running', undefined, true);
    const text = screen.getByText("Can't see your face. Move into the light.");
    // Inside the fixed box: a message below it would push every control down and back up.
    expect(text.closest('.aspect-square')).not.toBeNull();
    cleanup();
    show('running');
    expect(screen.queryByText("Can't see your face. Move into the light.")).toBeNull();
    cleanup();
    show('idle', undefined, true);
    expect(screen.queryByText("Can't see your face. Move into the light.")).toBeNull();
  });

  it('always states that the face stays on the phone', () => {
    show('idle');
    expect(screen.getByText('Your face stays on this phone. Only the avatar is shown.')).toBeTruthy();
  });
});

describe('FaceAvatarPrototype without 3D', () => {
  it('starts on Face, because jsdom cannot draw 3D, and offers only the drawings', () => {
    show('running');
    expect(screen.getByRole('button', { name: 'Face' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.queryByRole('button', { name: 'Bear' })).toBeNull();
    expect(screen.getByText(/can't draw 3D/)).toBeTruthy();
  });
});

describe('FaceAvatarPrototype errors', () => {
  const cases: { kind: ErrorKind; text: string; detail: boolean }[] = [
    { kind: 'denied', text: 'Camera access was blocked. Allow the camera for this site in the browser settings, then try again.', detail: false },
    { kind: 'none', text: 'No front camera found.', detail: false },
    { kind: 'insecure', text: 'The camera only works on a secure page. Open it at localhost (adb reverse) or over https.', detail: false },
    { kind: 'busy', text: "The camera couldn't start. Close other apps using the camera, then try again.", detail: true },
    { kind: 'library', text: "The face reader didn't load. Check the connection and try again.", detail: true },
  ];

  it.each(cases)('$kind shows its text and a Try again button', ({ kind, text }) => {
    show('error', { kind, detail: 'technical-detail' });
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it.each(cases)('$kind shows the technical detail only when expected', ({ kind, detail }) => {
    show('error', { kind, detail: 'technical-detail' });
    expect(screen.queryByText('technical-detail') !== null).toBe(detail);
  });
});

describe('FaceAvatarPrototype takes panel', () => {
  it('swaps the avatar for the big camera picture and keeps the same <video> element', () => {
    show('running');
    const hook = mockHook.current as { videoRef: { current: HTMLVideoElement | null } };
    const before = hook.videoRef.current;
    expect(before).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Record test takes' }));
    expect(screen.getByRole('heading', { name: 'Test takes' })).toBeTruthy();
    expect(hook.videoRef.current).toBe(before);
    expect(before?.className).toContain('h-[20vh]');
    expect(before?.className).not.toContain('absolute');
    expect(document.querySelector('svg, canvas, [data-avatar]')).toBeNull();
    expect(screen.queryByText('Your face stays on this phone. Only the avatar is shown.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(hook.videoRef.current).toBe(before);
    expect(screen.getByText('Your face stays on this phone. Only the avatar is shown.')).toBeTruthy();
  });
});
