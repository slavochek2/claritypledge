/**
 * P1795: an event read that answers with a row lacking `id` (and `location`) crashed the event page for a logged-out
 * visitor (Sentry JAVASCRIPT-REACT-48 / -49). The upstream cause is unknown; these pin the defence: such a row reads as
 * not found, and a missing location never throws.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSingle = vi.fn();
const mockMaybeSingle = vi.fn();

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: () => {
      const chain = { select: () => chain, eq: () => chain, single: () => mockSingle(), maybeSingle: () => mockMaybeSingle() };
      return chain;
    },
    rpc: () => ({ select: () => ({ maybeSingle: () => mockMaybeSingle() }) }),
  },
}));

beforeEach(() => { mockSingle.mockReset(); mockMaybeSingle.mockReset(); });

describe('P1795: a row without id reads as not found', () => {
  it('from the direct table read', async () => {
    mockSingle.mockResolvedValue({ data: { slug: 's' }, error: null });
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
    const { selectEventRowBySlug } = await import('@/app/data/event-slug-and-group-reads');
    expect(await selectEventRowBySlug('s', false)).toBeNull();
  });

  it('from the exact-slug function', async () => {
    mockSingle.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } });
    mockMaybeSingle.mockResolvedValue({ data: { slug: 's', host: null }, error: null });
    const { selectEventRowBySlug } = await import('@/app/data/event-slug-and-group-reads');
    expect(await selectEventRowBySlug('s', false)).toBeNull();
  });
});

describe('P1795: a missing location never throws', () => {
  it('classifyLocation(undefined)', async () => {
    const { classifyLocation } = await import('@/app/prototypes/events/location-utils');
    expect(() => classifyLocation(undefined as unknown as string)).not.toThrow();
  });
});
