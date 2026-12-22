/**
 * @file consent-api.test.ts
 * TDD tests for P37.2a Recording Consent Mechanism API functions
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';

// Mock supabase before importing the module that uses it
vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    auth: {
      signInAnonymously: vi.fn(),
      signInWithOtp: vi.fn(),
      getSession: vi.fn(),
    },
  },
}));

// Mock fetch for IP hashing
const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

// Mock crypto.subtle for hashing
const mockDigest = vi.fn();
vi.stubGlobal('crypto', {
  subtle: {
    digest: mockDigest,
  },
  randomUUID: () => 'mock-uuid-1234',
});

import { supabase } from '@/lib/supabase';

// We'll import the actual functions after implementing them
// For TDD, we define what we expect the API to look like

// P1893: saving first reads what is already on the profile, so an older build cannot lower it.
const readsNoVersion = () => ({
  eq: () => ({ maybeSingle: async () => ({ data: { accepted_terms_version: null }, error: null }) }),
});

describe('Consent API Functions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Reset navigator.userAgent mock
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 Test Browser',
      configurable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('CURRENT_TERMS_VERSION constant', () => {
    it('should export CURRENT_TERMS_VERSION as a valid semver-like string', async () => {
      const { CURRENT_TERMS_VERSION } = await import('@/lib/constants');
      expect(CURRENT_TERMS_VERSION).toMatch(/^v\d+\.\d+$/);
    });
  });

  describe('needsTermsAcceptance', () => {
    it('should return true when user has not accepted any terms', async () => {
      const mockFrom = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { accepted_terms_version: null },
              error: null,
            }),
          }),
        }),
      });
      vi.mocked(supabase.from).mockImplementation(mockFrom);

      const { needsTermsAcceptance } = await import('@/app/data/api');
      const result = await needsTermsAcceptance('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');

      expect(result).toBe(true);
      expect(mockFrom).toHaveBeenCalledWith('profiles');
    });

    it('should return true when user has outdated terms version', async () => {
      const mockFrom = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { accepted_terms_version: 'v0.9' }, // Old version
              error: null,
            }),
          }),
        }),
      });
      vi.mocked(supabase.from).mockImplementation(mockFrom);

      const { needsTermsAcceptance } = await import('@/app/data/api');
      const result = await needsTermsAcceptance('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');

      expect(result).toBe(true);
    });

    it('should return false when user has current terms version', async () => {
      const { CURRENT_TERMS_VERSION } = await import('@/lib/constants');
      const mockFrom = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: { accepted_terms_version: CURRENT_TERMS_VERSION },
              error: null,
            }),
          }),
        }),
      });
      vi.mocked(supabase.from).mockImplementation(mockFrom);

      const { needsTermsAcceptance } = await import('@/app/data/api');
      const result = await needsTermsAcceptance('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');

      expect(result).toBe(false);
    });

    it('should return true when profile fetch errors', async () => {
      const mockFrom = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { message: 'Profile not found' },
            }),
          }),
        }),
      });
      vi.mocked(supabase.from).mockImplementation(mockFrom);

      const { needsTermsAcceptance } = await import('@/app/data/api');
      const result = await needsTermsAcceptance('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');

      expect(result).toBe(true);
    });
  });

  describe('recordTermsAcceptance', () => {
    it('should update profile and insert audit record', async () => {
      const mockUpdate = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ is: async () => ({ error: null }) }),
      });
      const mockInsert = vi.fn().mockResolvedValue({ error: null });

      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === 'profiles') {
          return { select: readsNoVersion, update: mockUpdate } as any;
        }
        if (table === 'terms_acceptances') {
          return { insert: mockInsert } as any;
        }
        return {} as any;
      });

      // Mock IP fetch to fail gracefully
      mockFetch.mockRejectedValue(new Error('Network error'));

      const { recordTermsAcceptance } = await import('@/app/data/api');
      await recordTermsAcceptance('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');

      expect(mockUpdate).toHaveBeenCalled();
      expect(mockInsert).toHaveBeenCalled();
    });

    it('should throw error when profile update fails', async () => {
      const mockUpdate = vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ is: async () => ({ error: { message: 'Update failed' } }) }),
      });

      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === 'profiles') {
          return { select: readsNoVersion, update: mockUpdate } as any;
        }
        return { insert: vi.fn().mockResolvedValue({ error: null }) } as any;
      });

      mockFetch.mockRejectedValue(new Error('Network error'));

      const { recordTermsAcceptance } = await import('@/app/data/api');

      await expect(recordTermsAcceptance('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d')).rejects.toThrow(
        'Failed to record terms acceptance'
      );
    });

    // P1768: this test used to say a failed record is fine. A saved version without a record is
    // the defect, so the record now comes first and its failure stops the save.
    it('saves no version when the record cannot be saved', async () => {
      const mockUpdate = vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ is: async () => ({ error: null }) }) });
      const mockInsert = vi.fn().mockResolvedValue({ error: { message: 'Audit insert failed' } });
      vi.mocked(supabase.from).mockImplementation((table: string) =>
        (table === 'profiles' ? { select: readsNoVersion, update: mockUpdate } : { insert: mockInsert }) as any);
      mockFetch.mockRejectedValue(new Error('Network error'));

      const { recordTermsAcceptance } = await import('@/app/data/api');
      await expect(recordTermsAcceptance('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d')).rejects.toThrow('Failed to record terms acceptance');
      expect(mockUpdate).not.toHaveBeenCalled();
    });

    it('a record that already exists is not an error: the version is saved', async () => {
      const mockUpdate = vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ is: async () => ({ error: null }) }) });
      const mockInsert = vi.fn().mockResolvedValue({ error: { code: '23505', message: 'duplicate key' } });
      vi.mocked(supabase.from).mockImplementation((table: string) =>
        (table === 'profiles' ? { select: readsNoVersion, update: mockUpdate } : { insert: mockInsert }) as any);
      mockFetch.mockRejectedValue(new Error('Network error'));

      const { recordTermsAcceptance } = await import('@/app/data/api');
      await recordTermsAcceptance('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');
      expect(mockUpdate).toHaveBeenCalledWith({ accepted_terms_version: CURRENT_TERMS_VERSION });
    });

    it('P1893: a failed look at the saved version saves nothing and says so', async () => {
      const mockUpdate = vi.fn();
      const unreadable = () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: 'down' } }) }) });
      vi.mocked(supabase.from).mockImplementation((table: string) =>
        (table === 'profiles' ? { select: unreadable, update: mockUpdate } : { insert: async () => ({ error: null }) }) as any);
      mockFetch.mockRejectedValue(new Error('Network error'));

      const { recordTermsAcceptance } = await import('@/app/data/api');
      await expect(recordTermsAcceptance('a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d')).rejects.toThrow('Failed to record terms acceptance');
      expect(mockUpdate).not.toHaveBeenCalled();
    });
  });

  // P1768: the function writes the record; the profile's version must follow it, or ask again.
  describe('consumePendingTermsAcceptance', () => {
    const run = async (rpcResult: unknown, accounts: string[] = ['u1', 'u1']) => {
      const eq = vi.fn().mockResolvedValue({ error: null });
      const update = vi.fn().mockReturnValue({ eq });
      vi.mocked(supabase.from).mockImplementation(() => ({ update }) as any);
      (supabase as any).rpc = vi.fn().mockResolvedValue(rpcResult);
      (supabase as any).auth = { ...(supabase as any).auth, getSession: vi.fn().mockImplementation(async () => ({ data: { session: accounts.length ? { user: { id: accounts.shift() } } : null } })) };
      const { consumePendingTermsAcceptance } = await import('@/app/data/api');
      await consumePendingTermsAcceptance('n'.repeat(48));
      return { update, eq };
    };
    it('saves the recorded version on the profile', async () => {
      const { update, eq } = await run({ data: CURRENT_TERMS_VERSION, error: null });
      expect(update).toHaveBeenCalledWith({ accepted_terms_version: CURRENT_TERMS_VERSION });
      expect(eq).toHaveBeenCalledWith('id', 'u1');
    });
    it.each([['another account signed in meanwhile', ['u1', 'u2']], ['they signed out meanwhile', ['u1']], ['nobody was signed in', []]])('saves no version when %s', async (_name, accounts) => {
      const { update } = await run({ data: CURRENT_TERMS_VERSION, error: null }, accounts);
      expect(update).not.toHaveBeenCalled();
    });
    it.each([[{ data: null, error: null }], [{ data: null, error: { message: 'x' } }], [{ data: 'v1.9', error: null }]])('saves nothing when nothing was recorded for the current terms', async (r) => {
      const { update } = await run(r);
      expect(update).not.toHaveBeenCalled();
    });
  });

  describe('recordSessionConsent', () => {
    it('should insert consent record with session and user IDs', async () => {
      const mockInsert = vi.fn().mockResolvedValue({ error: null });

      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === 'session_consents') {
          return { insert: mockInsert } as any;
        }
        return {} as any;
      });

      mockFetch.mockRejectedValue(new Error('Network error'));

      const { recordSessionConsent } = await import('@/app/data/api');
      await recordSessionConsent('ABC123', 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');

      expect(mockInsert).toHaveBeenCalledWith(
        expect.objectContaining({
          session_id: 'ABC123',
          user_id: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d',
        })
      );
    });

    it('should throw error when insert fails', async () => {
      const mockInsert = vi.fn().mockResolvedValue({
        error: { message: 'Insert failed' }
      });

      vi.mocked(supabase.from).mockImplementation((table: string) => {
        if (table === 'session_consents') {
          return { insert: mockInsert } as any;
        }
        return {} as any;
      });

      mockFetch.mockRejectedValue(new Error('Network error'));

      const { recordSessionConsent } = await import('@/app/data/api');

      await expect(recordSessionConsent('ABC123', 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d')).rejects.toThrow(
        'Failed to record consent'
      );
    });
  });

  describe('verifySessionConsent', () => {
    it('should return true when consent record exists', async () => {
      const mockFrom = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: { id: 'consent-123' },
                error: null,
              }),
            }),
          }),
        }),
      });
      vi.mocked(supabase.from).mockImplementation(mockFrom);

      const { verifySessionConsent } = await import('@/app/data/api');
      const result = await verifySessionConsent('ABC123', 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');

      expect(result).toBe(true);
    });

    it('should return false when consent record does not exist', async () => {
      const mockFrom = vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: null,
                error: { message: 'Not found' },
              }),
            }),
          }),
        }),
      });
      vi.mocked(supabase.from).mockImplementation(mockFrom);

      const { verifySessionConsent } = await import('@/app/data/api');
      const result = await verifySessionConsent('ABC123', 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d');

      expect(result).toBe(false);
    });
  });

});
