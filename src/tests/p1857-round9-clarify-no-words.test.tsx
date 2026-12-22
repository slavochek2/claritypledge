/**
 * P1857 round 9, D114: Clarify pressed while the call's live text has no words yet leads to Your Mirror, which says it is
 * listening, instead of only "Nothing recorded yet". The toast stays where Your Mirror would have nothing to say about it.
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), { error: vi.fn() }),
  start: vi.fn(),
  capture: { roomId: null as string | null, destination: null as string | null },
}));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/app/data/clarify-service', async (orig) => ({ ...(await orig<typeof import('@/app/data/clarify-service')>()), startRecordingClarify: h.start }));
vi.mock('@/app/contexts/room-capture-context', async (orig) => ({ ...(await orig<typeof import('@/app/contexts/room-capture-context')>()), useRoomCapture: () => h.capture }));

import { useFirstText } from '@/app/components/calls/room/use-first-text';
import { RECORDING_NOTHING_YET_TOAST } from '@/app/components/session/capture-copy';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;
const pressed = async (roomId: string, onNoWords?: () => void) => {
  const { result } = renderHook(() => useClarifyRecording(roomId, 'chat-1', onNoWords), { wrapper });
  act(() => result.current.press());
  await waitFor(() => expect(result.current.pending).toBe(false));
};

beforeEach(() => {
  h.toast.mockClear();
  h.start.mockReset();
  h.start.mockResolvedValue({ status: 'empty' });
});

describe('a press that finds nothing recorded', () => {
  it('in a call with no words yet: it leads on, and nothing pops up', async () => {
    const onNoWords = vi.fn();
    await pressed('room-silent', onNoWords);
    expect(onNoWords).toHaveBeenCalledTimes(1);
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('where the words that are in are not this person\'s to read, and anywhere else: the toast says so', async () => {
    h.capture = { roomId: 'room-with-words', destination: 'chat-1' };
    renderHook(() => useFirstText(true));
    const onNoWords = vi.fn();
    await pressed('room-with-words', onNoWords);
    expect(onNoWords).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(RECORDING_NOTHING_YET_TOAST);
    h.toast.mockClear();
    await pressed('room-silent');
    expect(h.toast).toHaveBeenCalledWith(RECORDING_NOTHING_YET_TOAST);
  });
});
