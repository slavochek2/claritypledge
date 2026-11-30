/**
 * P1711 review round 117: the chat's live read carries who records, who stopped and when the room began through the real
 * mapper (getChatLiveTranscription), so a call's join and stop see them; an older server without the columns maps to
 * empty lists, which joins and stops nothing rather than breaking. Round 122: the read lists only a press of Stop (the server records it).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.hoisted(() => ({ row: null as unknown }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(() => Promise.resolve({ data: [rpc.row], error: null })) } }));

import { getChatLiveTranscription } from '@/app/data/chat-live-transcription';

const base = { room_id: 'r1', room_code: 'ABC', starter_name: 'Ada', recording_count: 2, i_am_recording: true };

beforeEach(() => { rpc.row = null; });

describe('P1711 the live read through its mapper', () => {
  it('keeps who records, who stopped and the room\'s start', async () => {
    rpc.row = { ...base, recording_ids: ['a', 'b'], stopped_ids: ['c'], room_created_at: '2026-11-27T10:00:00Z' };
    const live = await getChatLiveTranscription('chat-1');
    expect(live?.recordingIds).toEqual(['a', 'b']);
    expect(live?.stoppedIds).toEqual(['c']);
    expect(live?.roomCreatedAt).toBe('2026-11-27T10:00:00Z');
  });

  // Test change (round 122): the round 121 heard-from times and the round 120 request stamp are removed. They existed only
  // so a call could guess whether an ended seat was a Stop; the server now lists only a press of Stop, so the read no
  // longer carries either. This checks they are gone, so a stale field cannot drive a stop again.
  it('round 122: carries no heard-from times and no request stamp', async () => {
    rpc.row = { ...base, recording_ids: ['a'], recording_seen_at: ['2026-01-01T00:00:00Z'] };
    const live = await getChatLiveTranscription('chat-1');
    expect(live).not.toHaveProperty('recordingSeen');
    expect(live).not.toHaveProperty('requestedAt');
  });

  it('a server without the new columns reads as nobody named', async () => {
    rpc.row = base;
    const live = await getChatLiveTranscription('chat-1');
    expect(live?.recordingIds).toEqual([]);
    expect(live?.stoppedIds).toEqual([]);
    expect(live?.roomCreatedAt).toBeNull();
  });
});
