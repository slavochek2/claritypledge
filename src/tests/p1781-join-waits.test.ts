/** P1781: joining a live session right after sign-up saves that answer before it decides to ask. */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const save = vi.fn();
vi.mock('@/app/data/signup-tick', () => ({ saveSignupTick: (id: string) => save(id) }));
vi.mock('@/app/data/api', () => ({ needsTermsAcceptance: async () => true }));
vi.mock('@/lib/report-unless-blip', () => ({ reportUnlessBlip: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { from: () => ({ select: () => ({ eq: () => ({ single: async () => ({ data: { accepted_terms_version: null }, error: null }) }) }) }) },
}));

import { blockingTermsPrompt } from '@/app/data/terms-accepted';

describe('P1781: blockingTermsPrompt', () => {
  beforeEach(() => vi.clearAllMocks());

  it('waits for a slow save, then does not ask', async () => {
    save.mockReturnValue(new Promise((resolve) => setTimeout(() => resolve(true), 30)));
    expect(await blockingTermsPrompt('u')).toBeNull();
  });
  it('no answer: asks', async () => {
    save.mockResolvedValue(false);
    expect((await blockingTermsPrompt('u'))?.mode).toBe('block');
  });
  it('saving fails: asks', async () => {
    save.mockRejectedValue(new Error('offline'));
    expect((await blockingTermsPrompt('u'))?.mode).toBe('block');
  });
});
