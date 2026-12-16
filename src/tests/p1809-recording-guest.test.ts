/**
 * P1809 D14: a guest in a recorded call is told, and their device records nothing.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({ join: vi.fn(), present: vi.fn(async () => true) }));
vi.mock('@/app/data/call-recordings', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/call-recordings')>()),
  getLiveRecording: vi.fn(async () => ({ recordingId: 'rec', startedBy: 'host', starterName: 'Hana', startedAt: '2026-12-16T00:00:00Z', iRecord: false })),
  joinRecording: server.join,
  markPresent: server.present,
}));
vi.mock('@/lib/recording/recorder-format', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/recording/recorder-format')>()),
  pickRecorderFormat: () => ({ container: 'webm', av: 'video/webm', audio: 'audio/webm' }),
}));
vi.mock('@/lib/recording/device-kind', () => ({ isPhoneOrTablet: () => false }));

import { useCallRecording } from '@/app/contexts/use-call-recording';
import { getLiveRecording } from '@/app/data/call-recordings';
import { FinishLedger } from '@/lib/recording/finish-ledger';

beforeEach(() => server.join.mockReset());
afterEach(() => vi.clearAllMocks());

const uploads = { uploader: null, ledger: new FinishLedger('me'), progress: { pendingBytes: 0, pendingSegments: 0 }, pacing: { current: { phase: 'after-call' as const } } };
const call = { status: 'in-call', room: () => null } as never;
const setTap = () => undefined;
const mount = (held: boolean) => renderHook(() => useCallRecording({ account: 'me', held, conversationId: 'c', call, uploads, setTap }));

it('a guest sees the recording, is marked present, and their device records nothing', async () => {
  const { result } = mount(true);
  await waitFor(() => expect(result.current.snapshot.live?.recordingId).toBe('rec'));
  expect(result.current.snapshot.mine).toEqual({ kind: 'cannot', recordingId: 'rec', reason: 'unsupported' });
  expect(result.current.canRecord).toBe(false);
  expect(server.present).toHaveBeenCalledWith('rec', false);
  expect(server.join).not.toHaveBeenCalled();
});

it('control: a registered person counts down to record', async () => {
  const { result } = mount(false);
  await waitFor(() => expect(result.current.snapshot.mine.kind).toBe('countdown'));
  expect(result.current.canRecord).toBe(true);
});

it('a guest\'s hidden tab asks nothing about the recording until it is looked at; anyone else\'s reads at once', async () => {
  const see = (state: string) => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  see('hidden');
  try {
    const guest = mount(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(getLiveRecording).not.toHaveBeenCalled();
    see('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await waitFor(() => expect(guest.result.current.snapshot.live?.recordingId).toBe('rec'));
    guest.unmount();
    vi.mocked(getLiveRecording).mockClear();
    see('hidden');
    mount(false);
    await waitFor(() => expect(getLiveRecording).toHaveBeenCalledTimes(1));
  } finally {
    delete (document as { visibilityState?: unknown }).visibilityState; // the document's own again
  }
});
