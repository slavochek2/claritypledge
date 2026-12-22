/** P1768: a private letter's own terms popup and the site's popup never both wait for an answer. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

type Row = { data: { accepted_terms_version: string | null } | null; error: null };
const read = vi.fn<() => Promise<Row>>();
const insert = vi.fn();
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (table: string) =>
      table === 'terms_acceptances'
        ? { insert: (row: unknown) => insert(row) }
        : {
            // single: the popup's own check. maybeSingle: the save looking at what is there first (P1893).
            select: () => ({ eq: () => ({ single: () => read(), maybeSingle: async () => ({ data: { accepted_terms_version: null }, error: null }) }) }),
            update: () => ({ eq: () => ({ is: async () => ({ error: null }) }) }),
          },
  },
}));
vi.mock('@/app/data/consent-helpers', () => ({ hashIP: async () => null, isValidUUID: () => true }));
vi.mock('@/app/data/api', async () => ({ recordTermsAcceptance: (await import('@/app/data/terms-records')).recordTermsAcceptance }));

import { useLetterStaleTerms } from '@/app/components/letters/use-letter-stale-terms';
import { recordTermsAcceptance } from '@/app/data/terms-records';

const reader = { id: 'r-1768' };
const open = () => renderHook(() => useLetterStaleTerms(reader, {}, 'cover'));
const none: Row = { data: { accepted_terms_version: null }, error: null };

describe('P1768: the letter popup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    insert.mockResolvedValue({ error: null });
  });

  it('opens for a reader with no version, and closes when another popup is answered', async () => {
    read.mockResolvedValue(none);
    const { result } = open();
    await waitFor(() => expect(result.current.showStaleTerms).toBe(true));
    await act(() => recordTermsAcceptance(reader.id));
    expect(result.current).toMatchObject({ showStaleTerms: false, staleTermsResolved: true });
  });

  it('does not open late: an answer given while its check is on the way wins', async () => {
    let finish!: (row: Row) => void;
    read.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { result } = open();
    await act(() => recordTermsAcceptance(reader.id));
    await act(async () => finish(none));
    expect(result.current).toMatchObject({ showStaleTerms: false, staleTermsResolved: true });
  });

  it('a dismissed notice or a failed save does not close it', async () => {
    read.mockResolvedValue(none);
    const { result } = open();
    await waitFor(() => expect(result.current.showStaleTerms).toBe(true));
    await act(() => recordTermsAcceptance(reader.id, 'notice'));
    insert.mockResolvedValue({ error: { code: '500' } });
    await act(() => recordTermsAcceptance(reader.id).catch(() => {}));
    expect(result.current).toMatchObject({ showStaleTerms: true, staleTermsResolved: false });
  });

  it('its own answer saves one record', async () => {
    read.mockResolvedValue(none);
    const { result } = open();
    await waitFor(() => expect(result.current.showStaleTerms).toBe(true));
    await act(() => result.current.handleStaleTermsAccept());
    expect(insert).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ showStaleTerms: false, staleTermsResolved: true });
  });
});
