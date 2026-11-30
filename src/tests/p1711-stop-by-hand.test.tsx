/**
 * P1711 review round 122: a call in a chat stops for everyone only on a press of Stop, and the server learns it was one
 * from the `p_stop` argument. This pins both sides of the flag:
 *  - the request: a Stop sends `p_stop: true`; a plain end sends exactly what it sent before the flag existed, so it also
 *    works against a server without the migration and is never read as a Stop;
 *  - the call's automatic stop (this person stopped because someone else pressed Stop) is a plain end, so it does not
 *    itself stop anyone else.
 * The buttons that send the flag are pinned where they are tested (the capture bar, the call screen); End call and the
 * room switch are pinned as plain ends in p1711-founder-1126 and p1604-provider-session-rules.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, renderHook } from '@testing-library/react';
import { _resetMyStopsForTesting, useStoppedHere } from '@/app/contexts/my-stops';
import { MemoryRouter } from 'react-router-dom';
import type { ChatSummary } from '@/app/data/chat-service';

const h = vi.hoisted(() => ({
  rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
  endMyCapture: vi.fn(() => Promise.resolve()),
  stop: null as null | (() => void),
}));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Ada', email: 'ada@example.com' }, sessionChecked: true }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({
  useRoomCapture: () => ({ phase: 'capturing', conversationId: 'c1', eventId: null, roomId: 'r1', startCapture: vi.fn(), endMyCapture: h.endMyCapture }),
}));
vi.mock('@/app/contexts/call-context', () => ({ useRoomCall: () => null }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: async () => null }));
vi.mock('@/app/data/room-transcription-state', () => ({ getChatTranscriptionProcessing: async () => [] }));
vi.mock('@/app/contexts/call-auto-transcribe', async (importActual) => {
  const actual = await importActual<typeof import('@/app/contexts/call-auto-transcribe')>();
  return { ...actual, useAutoTranscribe: (input: { stop: () => void }) => { h.stop = input.stop; } };
});

import { endMyCapture } from '@/app/data/transcribe-service';
import { CallAutoTranscribePart } from '@/app/pages/chat/ChatTranscribe';

beforeEach(() => { h.rpc.mockClear(); h.endMyCapture.mockClear(); h.stop = null; });

describe('P1711 the Stop flag (round 122)', () => {
  it('a Stop tells the server it was a Stop', async () => {
    await endMyCapture('r1', { stop: true });
    expect(h.rpc).toHaveBeenCalledWith('end_transcribe_room_capture', { p_room_id: 'r1', p_stop: true });
  });

  // Added (founder UAT 2026-11-30): after their own Stop this tab offers no Join for that transcript; a plain end
  // (End call, a stop caused by someone else) leaves the offer alone.
  it('a Stop marks the room as stopped here; a plain end does not', async () => {
    _resetMyStopsForTesting();
    const seen = renderHook(({ room }) => useStoppedHere(room), { initialProps: { room: 'r9' } });
    await endMyCapture('r9');
    expect(seen.result.current).toBe(false);
    await act(async () => { await endMyCapture('r9', { stop: true }); });
    expect(seen.result.current).toBe(true);
    seen.rerender({ room: 'r10' });   // a new transcript is a new room: offered as usual
    expect(seen.result.current).toBe(false);
  });

  it('a Stop the server never heard is forgotten, so Join is offered again (review: Gemini 1, GLM 1)', async () => {
    _resetMyStopsForTesting();
    const seen = renderHook(() => useStoppedHere('r11'));
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    await act(async () => { await expect(endMyCapture('r11', { stop: true })).rejects.toThrow('offline'); });
    expect(seen.result.current).toBe(false);
  });

  it('a plain end sends only the room, as before the flag', async () => {
    await endMyCapture('r1');
    await endMyCapture('r1', { stop: false });
    expect(h.rpc).toHaveBeenNthCalledWith(1, 'end_transcribe_room_capture', { p_room_id: 'r1' });
    expect(h.rpc).toHaveBeenNthCalledWith(2, 'end_transcribe_room_capture', { p_room_id: 'r1' });
  });

  it('the call stopping this person because someone else pressed Stop is a plain end', () => {
    render(<MemoryRouter><CallAutoTranscribePart chat={{ conversationId: 'c1', kind: 'dm' } as ChatSummary} /></MemoryRouter>);
    act(() => h.stop!());
    expect(h.endMyCapture).toHaveBeenCalledTimes(1);
    expect(h.endMyCapture).toHaveBeenCalledWith('r1');   // no second argument: not a Stop
  });
});
