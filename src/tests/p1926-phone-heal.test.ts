import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';

// P1926 phone check: a tap whose record reached the server, with the app closed before the
// profile was moved, must not be asked again. On Android the device's own note of the tap can
// be lost on close, so the server's record is the evidence.
const state = vi.hoisted(() => ({ profile: 'v2.2' as string | null, records: [] as string[], updates: [] as unknown[], updateFails: false }));

vi.mock('@/lib/supabase', () => {
  const profiles = () => ({
    select: () => ({ eq: () => ({ single: async () => ({ data: { accepted_terms_version: state.profile }, error: null }) }) }),
    update: (row: { accepted_terms_version: string }) => {
      const run = async () => {
        if (state.updateFails) return { error: { message: 'offline' } };
        state.updates.push(row); state.profile = row.accepted_terms_version; return { error: null };
      };
      const chain = { eq: () => chain, is: () => chain, then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => run().then(ok, bad) };
      return chain;
    },
  });
  const acceptances = () => {
    const filters: Record<string, string> = {};
    const chain = {
      select: () => chain,
      eq: (col: string, val: string) => { filters[col] = val; return chain; },
      limit: () => chain,
      maybeSingle: async () => ({ data: state.records.includes(filters.terms_version) ? { terms_version: filters.terms_version } : null, error: null }),
    };
    return chain;
  };
  return { supabase: { from: (t: string) => (t === 'profiles' ? profiles() : acceptances()), auth: { getSession: async () => ({ data: { session: null } }) } } };
});

const ID = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

describe('P1926: the server record of a tap is enough', () => {
  beforeEach(() => { state.profile = 'v2.2'; state.records = []; state.updates = []; state.updateFails = false; });

  it('a record for the current terms: not asked again, and the account is brought up to date', async () => {
    state.records = [CURRENT_TERMS_VERSION];
    const { needsTermsAcceptance } = await import('@/app/data/api');
    expect(await needsTermsAcceptance(ID)).toBe(false);
    expect(state.profile).toBe(CURRENT_TERMS_VERSION);
  });

  it('no record: asked, and nothing is saved for them', async () => {
    const { needsTermsAcceptance } = await import('@/app/data/api');
    expect(await needsTermsAcceptance(ID)).toBe(true);
    expect(state.updates).toEqual([]);
  });

  it('a record for older terms only: asked, nothing saved', async () => {
    state.records = ['v2.2'];
    const { needsTermsAcceptance } = await import('@/app/data/api');
    expect(await needsTermsAcceptance(ID)).toBe(true);
    expect(state.updates).toEqual([]);
  });

  it('the update fails: asked rather than let through with the account still behind', async () => {
    state.records = [CURRENT_TERMS_VERSION]; state.updateFails = true;
    const { needsTermsAcceptance } = await import('@/app/data/api');
    expect(await needsTermsAcceptance(ID)).toBe(true);
  });
});
