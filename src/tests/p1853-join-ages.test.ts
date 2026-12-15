/** P1853: how long ago a join began, by the server's clock; unreadable means null, never an error. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ rows: vi.fn(), clock: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (t: string) => { h.from(t); return { select: (c: string) => ({ in: (k: string, ids: string[]) => h.rows(c, k, ids) }) }; },
    rpc: (n: string) => h.clock(n),
  },
}));
import { readJoinAges } from '@/app/data/call-recordings';

const NOW = Date.parse('2026-12-09T10:10:00Z');
beforeEach(() => {
  h.rows.mockReset().mockResolvedValue({ data: [{ id: 'rec-1', combined_at: '2026-12-09T10:08:00Z' }, { id: 'rec-2', combined_at: null }], error: null });
  h.clock.mockReset().mockResolvedValue({ data: NOW, error: null });
});

describe('readJoinAges', () => {
  it('measures against the server\'s clock, whatever this computer says', async () => {
    expect([...(await readJoinAges(['rec-1', 'rec-2']))!]).toEqual([['rec-1', 120_000]]);
    expect(h.from).toHaveBeenCalledWith('call_recordings');
    expect(h.rows).toHaveBeenCalledWith('id, combined_at', 'id', ['rec-1', 'rec-2']);
    expect(h.clock).toHaveBeenCalledWith('recording_server_now');
  });
  it.each([
    ['the rows fail', () => h.rows.mockResolvedValue({ data: null, error: { message: 'no' } })],
    ['the clock fails', () => h.clock.mockResolvedValue({ data: null, error: { message: 'no' } })],
    ['the network drops', () => h.rows.mockRejectedValue(new Error('offline'))],
  ])('is null when %s', async (_n, breakIt) => {
    breakIt();
    expect(await readJoinAges(['rec-1'])).toBeNull();
  });
});
