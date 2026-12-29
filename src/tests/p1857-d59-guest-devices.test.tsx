/**
 * @file p1857-d59-guest-devices.test.tsx
 * @description P1857 D59: the meeting-link page's own device menu. A remembered camera is used when the preview turns on; a pick with
 * the preview off only remembers; a pick with it on swaps the stream; a failed pick keeps the old one; a late pick never leaks a track;
 * nothing asks for permission before Allow; both menus render on the tile.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, renderHook, act, screen, fireEvent } from '@testing-library/react';
import { createRef } from 'react';
import { useGuestPreview, type GuestHandle } from '@/app/pages/meeting/use-guest-preview';
import { GuestTile } from '@/app/pages/meeting/GuestTile';
import { preferredDevice, rememberDevice } from '@/lib/calls/call-devices';

const getUserMedia = vi.fn();
const made: { id: string; stop: ReturnType<typeof vi.fn> }[] = [];
function stream(id: string) {
  const stop = vi.fn();
  made.push({ id, stop });
  const track = { stop, getSettings: () => ({ deviceId: id }), addEventListener: vi.fn() };
  return { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
}
const videoArg = (call: number) => (getUserMedia.mock.calls[call]![0] as { video: unknown }).video;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  made.length = 0;
  getUserMedia.mockImplementation(async (c: { video?: { deviceId?: { exact?: string; ideal?: string } } | boolean }) =>
    stream(typeof c.video === 'object' ? c.video.deviceId?.exact ?? c.video.deviceId?.ideal ?? 'default' : 'default'));
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia, enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'm1', label: '' }, { kind: 'videoinput', deviceId: 'c1', label: '' }] },
    configurable: true,
  });
  Object.defineProperty(navigator, 'permissions', { value: { query: async () => ({ state: 'prompt' }) }, configurable: true });
});

function setup() {
  const handle = createRef<GuestHandle | null>() as { current: GuestHandle | null };
  return renderHook(() => useGuestPreview(handle, true));
}

describe('P1857 D59 guest devices', () => {
  it('turning the camera on uses the remembered camera as a wish', async () => {
    rememberDevice('cam', 'c2');
    const { result } = setup();
    await act(async () => { await result.current.toggleCamera(); });
    expect(videoArg(0)).toEqual({ deviceId: { exact: 'c2' } });
    expect(result.current.camOn).toBe(true);
  });

  it('a pick with the preview off remembers and opens nothing', async () => {
    const { result } = setup();
    let ok = false;
    await act(async () => { ok = await result.current.devices.pick('cam', 'c2'); });
    expect(ok).toBe(true);
    expect(preferredDevice('cam')).toBe('c2');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(result.current.camOn).toBe(false);
  });

  it('a pick while the first camera is still opening: the preview changes to the picked one, and the first is let go', async () => {
    let open: (s: MediaStream) => void = () => undefined;
    getUserMedia.mockImplementationOnce(() => new Promise<MediaStream>((r) => { open = r; }));
    const { result } = setup();
    let turning: Promise<void> = Promise.resolve();
    act(() => { turning = result.current.toggleCamera(); });
    await act(async () => { await result.current.devices.pick('cam', 'c2'); });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await act(async () => { open(stream('c1')); await turning; });
    expect(result.current.devices.inUse?.('cam')).toBe('c2');
    expect(result.current.camOn).toBe(true);
    expect(made.find((m) => m.id === 'c1')?.stop).toHaveBeenCalled();
  });

  it('mic and speaker picks are remembered, no device opened', async () => {
    const { result } = setup();
    await act(async () => { await result.current.devices.pick('mic', 'm2'); await result.current.devices.pick('speaker', 's2'); });
    expect(preferredDevice('mic')).toBe('m2');
    expect(preferredDevice('speaker')).toBe('s2');
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('a pick with the preview on swaps the stream and stops the old tracks', async () => {
    const { result } = setup();
    await act(async () => { await result.current.toggleCamera(); });
    const before = result.current.stream;
    let ok = false;
    await act(async () => { ok = await result.current.devices.pick('cam', 'c2'); });
    expect(ok).toBe(true);
    expect(videoArg(1)).toEqual({ deviceId: { exact: 'c2' } });
    expect(result.current.stream).not.toBe(before);
    expect(made[0]!.stop).toHaveBeenCalled();
    expect(made[1]!.stop).not.toHaveBeenCalled();
    expect(preferredDevice('cam')).toBe('c2');
    expect(result.current.devices.inUse?.('cam')).toBe('c2');
  });

  it('a failed pick keeps the old camera and resolves false', async () => {
    const { result } = setup();
    await act(async () => { await result.current.toggleCamera(); });
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'OverconstrainedError' }));
    let ok = true;
    await act(async () => { ok = await result.current.devices.pick('cam', 'gone'); });
    expect(ok).toBe(false);
    expect(made[0]!.stop).not.toHaveBeenCalled();
    expect(result.current.camOn).toBe(true);
    expect(preferredDevice('cam')).toBeNull();
  });

  it('a phone that cannot hold two cameras: old one let go, retry succeeds', async () => {
    const { result } = setup();
    await act(async () => { await result.current.toggleCamera(); });
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotReadableError' }));
    let ok = false;
    await act(async () => { ok = await result.current.devices.pick('cam', 'c2'); });
    expect(ok).toBe(true);
    expect(made[0]!.stop).toHaveBeenCalled();
    expect(result.current.devices.inUse?.('cam')).toBe('c2');
  });

  it('a phone where the retry fails too: the old camera is reopened', async () => {
    const { result } = setup();
    await act(async () => { await result.current.toggleCamera(); });
    const err = () => Object.assign(new Error('x'), { name: 'NotReadableError' });
    getUserMedia.mockRejectedValueOnce(err()).mockRejectedValueOnce(err());
    let ok = true;
    await act(async () => { ok = await result.current.devices.pick('cam', 'c2'); });
    expect(ok).toBe(false);
    expect(result.current.camOn).toBe(true);
    expect(result.current.devices.inUse?.('cam')).toBe('default'); // reopened by the old track's id
  });

  it('a pick that resolves after the camera was turned off stops its tracks', async () => {
    const { result } = setup();
    await act(async () => { await result.current.toggleCamera(); });
    let resolve!: (s: MediaStream) => void;
    getUserMedia.mockImplementationOnce(() => new Promise<MediaStream>((r) => { resolve = r; }));
    let pick!: Promise<boolean>;
    act(() => { pick = result.current.devices.pick('cam', 'c2'); });
    await act(async () => { await result.current.toggleCamera(); }); // off while opening
    const late = stream('c2');
    await act(async () => { resolve(late); await pick; });
    expect(made.find((m) => m.id === 'c2')!.stop).toHaveBeenCalled();
    expect(result.current.camOn).toBe(false);
    expect(result.current.stream).toBeNull();
  });

  it('a pick that resolves after stopAll (the call started) stops its tracks', async () => {
    const { result } = setup();
    await act(async () => { await result.current.toggleCamera(); });
    let resolve!: (s: MediaStream) => void;
    getUserMedia.mockImplementationOnce(() => new Promise<MediaStream>((r) => { resolve = r; }));
    let pick!: Promise<boolean>;
    act(() => { pick = result.current.devices.pick('cam', 'c2'); });
    act(() => result.current.stopAll());
    await act(async () => { resolve(stream('c2')); await pick; });
    expect(made.find((m) => m.id === 'c2')!.stop).toHaveBeenCalled();
    expect(result.current.stream).toBeNull();
  });

  it('nothing opens a device on mount or on opening a menu before Allow', async () => {
    const { result } = setup();
    render(<GuestTile preview={result.current} person={{ name: 'Grace' }} />);
    expect(getUserMedia).not.toHaveBeenCalled();
    await act(async () => { fireEvent.pointerDown(screen.getByTestId('device-menu-mic'), { button: 0, ctrlKey: false }); fireEvent.click(screen.getByTestId('device-menu-mic')); });
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  // P1857 round 7, D104 replaced D59's separate device button on a phone: each button keeps its own arrow at every size.
  it('the tile renders both arrow menus and no separate device button', () => {
    const { result } = setup();
    render(<GuestTile preview={result.current} person={{ name: 'Grace' }} />);
    expect(screen.getByTestId('device-menu-mic')).toBeTruthy();
    expect(screen.getByTestId('device-menu-cam')).toBeTruthy();
    expect(screen.queryByTestId('device-menu-all')).toBeNull();
  });
});
