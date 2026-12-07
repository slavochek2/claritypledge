/**
 * P1795: an event read that answers with a row lacking `id` (and `location`) crashed the event page for a logged-out
 * visitor (Sentry JAVASCRIPT-REACT-48 / -49). The upstream cause is unknown; these pin the defence: such a row reads as
 * not found, and a missing location never throws.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockSingle = vi.fn();
const mockCapture = vi.fn();
vi.mock('@sentry/react', () => ({ captureMessage: (...a: unknown[]) => mockCapture(...a) }));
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

beforeEach(() => { mockSingle.mockReset(); mockMaybeSingle.mockReset(); mockCapture.mockReset(); });

describe('P1795: a row without id reads as not found', () => {
  it('from the direct table read', async () => {
    mockSingle.mockResolvedValue({ data: { slug: 's' }, error: null });
    mockMaybeSingle.mockResolvedValue({ data: null, error: null });
    const { selectEventRowBySlug } = await import('@/app/data/event-slug-and-group-reads');
    expect(await selectEventRowBySlug('s', false)).toBeNull();
    const extras = mockCapture.mock.calls.map(c => (c[1] as { extra: Record<string, unknown> }).extra);
    expect(extras[0]).toEqual({ via: 'table', keys: ['slug'], shape: 'object' });
    expect(JSON.stringify(extras)).not.toContain('"s"'); // the slug (a hidden event's link) is never sent
  });

  it('a malformed table row is rescued by a good row from the exact-slug function', async () => {
    mockSingle.mockResolvedValue({ data: { slug: 's' }, error: null });
    mockMaybeSingle.mockResolvedValue({ data: { id: 'e1', slug: 's' }, error: null });
    const { selectEventRowBySlug } = await import('@/app/data/event-slug-and-group-reads');
    expect(await selectEventRowBySlug('s', false)).toEqual({ id: 'e1', slug: 's' });
  });

  it('from the exact-slug function', async () => {
    mockSingle.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } });
    mockMaybeSingle.mockResolvedValue({ data: { slug: 's', host: null }, error: null });
    const { selectEventRowBySlug } = await import('@/app/data/event-slug-and-group-reads');
    expect(await selectEventRowBySlug('s', false)).toBeNull();
    expect(mockCapture).toHaveBeenCalledTimes(1);
    expect(mockCapture.mock.calls[0][1].extra).toEqual({ via: 'rpc', keys: ['slug', 'host'], shape: 'object' });
  });

  it('an array or a primitive is not a row', async () => {
    mockSingle.mockResolvedValue({ data: null, error: { code: 'PGRST116', message: 'no rows' } });
    const { selectEventRowBySlug } = await import('@/app/data/event-slug-and-group-reads');
    mockMaybeSingle.mockResolvedValue({ data: [{ id: 'e1' }], error: null });
    expect(await selectEventRowBySlug('s', false)).toBeNull();
    mockMaybeSingle.mockResolvedValue({ data: 'oops', error: null });
    expect(await selectEventRowBySlug('s', false)).toBeNull();
    expect(mockCapture.mock.calls.map(c => c[1].extra.shape)).toEqual(['array', 'string']);
  });
});

describe('P1795: a missing location never throws', () => {
  it('classifyLocation(undefined)', async () => {
    const { classifyLocation } = await import('@/app/prototypes/events/location-utils');
    const empty = classifyLocation('');
    expect(classifyLocation(undefined)).toEqual(empty);
    expect(classifyLocation(null)).toEqual(empty);
    expect(classifyLocation(123 as unknown as string)).toEqual(empty);
  });
});
