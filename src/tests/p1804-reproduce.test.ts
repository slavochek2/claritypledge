/**
 * P1804: the point embed crashed for a logged-out visitor because `point.text` was undefined
 * (Sentry JAVASCRIPT-REACT-4A). The prod row has its statement and a live anonymous read returns it,
 * so the upstream cause is unknown, as in P1795. These pin the defence: a point row without a string
 * `statement` reads as not found, and the hashtag helpers never throw on missing text.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSingle = vi.fn();
const mockCapture = vi.fn();
vi.mock('@sentry/react', () => ({ captureMessage: (...a: unknown[]) => mockCapture(...a) }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => {
      const chain = { select: () => chain, eq: () => chain, single: () => mockSingle() };
      return chain;
    },
  },
}));

beforeEach(() => { mockSingle.mockReset(); mockCapture.mockReset(); });

describe('P1804: a point row without its statement', () => {
  it('reads as not found and reports only its key names', async () => {
    mockSingle.mockResolvedValue({ data: { id: 'p1', tags: [] }, error: null });
    const { realPointsService } = await import('@/app/data/points-service-real');
    expect(await realPointsService.getPoint('p1')).toBeNull();
    const extra = (mockCapture.mock.calls[0]?.[1] as { extra: Record<string, unknown> } | undefined)?.extra;
    expect(extra).toEqual({ keys: ['id', 'tags'] });
  });

  it('a row with its statement still reads as a point, and nothing is reported', async () => {
    mockSingle.mockResolvedValue({ data: { id: 'p1', statement: 'A claim', tags: [] }, error: null });
    const { realPointsService } = await import('@/app/data/points-service-real');
    expect((await realPointsService.getPoint('p1'))?.statement).toBe('A claim');
    expect(mockCapture).not.toHaveBeenCalled();
  });

  it('an ordinary not-found (no row) returns null without reporting', async () => {
    mockSingle.mockResolvedValue({ data: null, error: null }); // reaches the guard's no-row branch
    const { realPointsService } = await import('@/app/data/points-service-real');
    expect(await realPointsService.getPoint('p1')).toBeNull();
    expect(mockCapture).not.toHaveBeenCalled();
  });
});

describe('P1804: hashtag helpers on missing text', () => {
  it('stripHashtags and extractHashtags do not throw on undefined', async () => {
    const { stripHashtags, extractHashtags } = await import('@/lib/utils');
    expect(stripHashtags(undefined as unknown as string, [])).toBe('');
    expect(extractHashtags(undefined as unknown as string)).toEqual([]);
  });
});
