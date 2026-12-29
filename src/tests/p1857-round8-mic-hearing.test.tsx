/**
 * @file p1857-round8-mic-hearing.test.tsx
 * @description P1857 round 8, D105: before the call the microphone button shows on only while the browser really gives sound,
 * its dots move when you speak, it is crossed out with "Allow microphone" otherwise, and the call never begins with it on when
 * the page showed it off. The question and the page: p1857-round6-mic, p1825-guest-waiting.
 */
import { createRef, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { GuestTile } from '@/app/pages/meeting/GuestTile';
import { useGuestPreview, type GuestHandle } from '@/app/pages/meeting/use-guest-preview';
import { useMicQuestion, type MicStep } from '@/app/pages/meeting/use-mic-question';
import { MicQuestion } from '@/app/pages/meeting/MicQuestion';

const handle = createRef<GuestHandle>() as { current: GuestHandle | null };
/** The meeting-link page's own wiring of the tile, the question and the preview (MeetingLinkPage). */
function Page({ step }: { step: MicStep }) {
  const held = useRef(handle).current;
  const preview = useGuestPreview(held, step !== null);
  const { question, toggleMic } = useMicQuestion(preview, step);
  return step && <><GuestTile preview={{ ...preview, toggleMic }} person={{ name: 'Grace Hopper' }} />{question.open && <MicQuestion question={question} action="ask-to-join" />}</>;
}

const perm = { state: 'granted' as PermissionState, listeners: new Set<() => void>() };
const changePermission = (to: PermissionState) => act(async () => { perm.state = to; perm.listeners.forEach((fn) => fn()); });
const getUserMedia = vi.fn();
type Track = { stop: ReturnType<typeof vi.fn>; end: () => void };
const tracks: Track[] = [];
function stream(): MediaStream {
  const ended = new Set<() => void>();
  const track = { stop: vi.fn(), addEventListener: (_: string, fn: () => void) => ended.add(fn), removeEventListener: (_: string, fn: () => void) => ended.delete(fn) };
  tracks.push({ stop: track.stop, end: () => act(() => [...ended].forEach((fn) => fn())) });
  return { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
}
const fails = (name: string) => () => Promise.reject(Object.assign(new Error('x'), { name }));

/** The analyser's samples: 128 is silence. */
let loud = false;
const closes = vi.fn();
class FakeAudioContext {
  state = 'running';
  resume = async () => undefined;
  close = async () => { closes(); };
  createAnalyser = () => ({ fftSize: 0, getByteTimeDomainData: (d: Uint8Array) => { d.forEach((_, i) => { d[i] = loud ? (i % 2 ? 228 : 28) : 128; }); } });
  createMediaStreamSource = () => ({ connect: () => undefined });
}

const setNav = (key: string, value: unknown) => Object.defineProperty(navigator, key, { value, configurable: true });
const mic = () => screen.getByRole('button', { name: /^(turn (on|off)|allow) microphone$/i });
const isOn = () => waitFor(() => expect(mic()).toHaveAttribute('aria-pressed', 'true'));
const isOff = () => waitFor(() => expect(mic()).toHaveAttribute('aria-pressed', 'false'));
const hint = () => screen.queryByTestId('guest-hint')?.textContent ?? null;
const speaking = () => screen.queryByTestId('call-mute-speaking') !== null;

beforeEach(() => {
  perm.state = 'granted';
  perm.listeners.clear();
  tracks.length = 0;
  loud = false;
  closes.mockClear();
  getUserMedia.mockReset();
  getUserMedia.mockImplementation(async () => stream());
  localStorage.clear();
  vi.stubGlobal('AudioContext', FakeAudioContext);
  setNav('mediaDevices', { getUserMedia, enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'a', label: 'A' }, { kind: 'audioinput', deviceId: 'b', label: 'B' }] });
  setNav('permissions', { query: async () => ({
    get state() { return perm.state; },
    addEventListener: (_: string, fn: () => void) => perm.listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => perm.listeners.delete(fn),
  }) });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (navigator as unknown as Record<string, unknown>).permissions;
});

describe('D105: the microphone before the call', () => {
  it('allowed: off until sound really comes in, then on, with no hint', async () => {
    let open!: (s: MediaStream) => void;
    getUserMedia.mockImplementationOnce(() => new Promise((r) => { open = r; }));
    render(<Page step="wait" />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledWith({ audio: true }));
    await isOff();
    await act(async () => open(stream()));
    await isOn();
    expect(hint()).toBeNull();
  });

  it.each([
    ['an audio context', class extends FakeAudioContext { override state = ((): string => { throw new Error('too many'); })(); }, 0],
    ['this microphone in it', class extends FakeAudioContext { createMediaStreamSource = () => { throw new Error('sample rate'); }; }, 1],
  ])('the browser refuses %s: the microphone is on without dots, and is let go when turned off', async (_, AC, closed) => {
    vi.stubGlobal('AudioContext', AC);
    render(<Page step="wait" />);
    await isOn();
    expect(speaking()).toBe(false);
    expect(closes).toHaveBeenCalledTimes(closed);
    fireEvent.click(mic());
    await isOff();
    expect(tracks).toHaveLength(1);
    expect(tracks[0].stop).toHaveBeenCalled();
  });

  it('the dots move while you speak and stop when you are silent', async () => {
    render(<Page step="wait" />);
    await isOn();
    expect(speaking()).toBe(false);
    loud = true;
    await waitFor(() => expect(speaking()).toBe(true));
    loud = false;
    await waitFor(() => expect(speaking()).toBe(false), { timeout: 2000 });
  });

  it.each(['prompt', 'denied'] as const)('%s: crossed out with "Allow microphone", and nothing is opened by itself', async (state) => {
    perm.state = state;
    render(<Page step="wait" />);
    await waitFor(() => expect(hint()).toBe('Allow microphone'));
    await isOff();
    expect(mic()).toHaveAccessibleName('Allow microphone');
    expect(mic()).not.toHaveAttribute('aria-disabled');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.queryByTestId('mic-question') !== null).toBe(state === 'prompt'); // the page's own question opens with the step
  });

  it('pressed while the browser was not asked: it asks, and a yes turns it on and answers the page\'s question too', async () => {
    perm.state = 'prompt';
    getUserMedia.mockImplementationOnce(async () => { perm.state = 'granted'; return stream(); });
    render(<Page step="wait" />);
    await screen.findByTestId('mic-question');
    await act(async () => { fireEvent.click(mic()); });
    await isOn();
    expect(screen.queryByTestId('mic-question')).toBeNull();
    expect(tracks[0]!.stop).toHaveBeenCalled(); // the asking's own
    expect(tracks[1]!.stop).not.toHaveBeenCalled();
  });

  it('pressed while blocked: the browser refuses without asking, so the way to allow it stands out', async () => {
    perm.state = 'denied';
    getUserMedia.mockImplementation(fails('NotAllowedError'));
    render(<Page step="wait" />);
    const line = await screen.findByTestId('guest-unblock');
    expect(line).not.toHaveAttribute('role');
    await act(async () => { fireEvent.click(mic()); });
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('allow the microphone');
    await isOff();
  });

  it('allowed for the site but refused all the same (the computer blocks it): never shown on', async () => {
    getUserMedia.mockImplementation(fails('NotAllowedError'));
    render(<Page step="wait" />);
    await waitFor(() => expect(hint()).toBe('Allow microphone'));
    await isOff();
    expect(handle.current!.choices().micOn).toBe(false);
  });

  it.each(['NotReadableError', 'NotFoundError'])('it cannot be opened (%s): off with "No microphone", the call begins with it off, and a press tries again', async (name) => {
    getUserMedia.mockImplementationOnce(fails(name));
    render(<Page step="wait" />);
    await waitFor(() => expect(hint()).toBe('No microphone'));
    await isOff();
    expect(handle.current!.choices().micOn).toBe(false);
    await act(async () => { fireEvent.click(mic()); });
    await isOn();
    expect(handle.current!.choices().micOn).toBe(true);
  });

  it('unplugged while on: off at once, and the call begins with it off', async () => {
    render(<Page step="wait" />);
    await isOn();
    tracks[0]!.end();
    expect(mic()).toHaveAttribute('aria-pressed', 'false');
    expect(hint()).toBe('No microphone');
    expect(handle.current!.choices().micOn).toBe(false);
  });

  it('the yes taken back while on: off, crossed out, and let go', async () => {
    render(<Page step="wait" />);
    await isOn();
    await changePermission('denied');
    await isOff();
    expect(hint()).toBe('Allow microphone');
    expect(tracks[0]!.stop).toHaveBeenCalled();
  });

  it('turned off by hand it is let go; the choice holds for the call', async () => {
    render(<Page step="wait" />);
    await isOn();
    fireEvent.click(mic());
    await isOff();
    expect(tracks[0]!.stop).toHaveBeenCalled();
    expect(closes).toHaveBeenCalled();
    expect(handle.current!.choices().micOn).toBe(false);
  });

  it('let go before the call opens it: `stopAll` ends it at once, also one still opening', async () => {
    render(<Page step="wait" />);
    await isOn();
    act(() => handle.current!.stopAll());
    expect(tracks[0]!.stop).toHaveBeenCalled();
    cleanup();

    let open!: (s: MediaStream) => void;
    getUserMedia.mockImplementationOnce(() => new Promise((r) => { open = r; }));
    render(<Page step="wait" />);
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    act(() => handle.current!.stopAll());
    await act(async () => open(stream()));
    expect(tracks.at(-1)!.stop).toHaveBeenCalled();
    expect(mic()).toHaveAttribute('aria-pressed', 'false');
  });

  it('a step without the tile lets it go', async () => {
    const view = render(<Page step="wait" />);
    await isOn();
    view.rerender(<Page step={null} />);
    expect(tracks[0]!.stop).toHaveBeenCalled();
  });
});
