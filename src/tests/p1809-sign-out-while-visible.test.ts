/** P1809 review round 10: a sign-out nobody pressed sends nothing from a hidden tab, also when the tab hides while it prepares. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sb = vi.hoisted(() => ({ signOut: vi.fn(async () => ({ error: null })) }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { signOut: sb.signOut } } }));
const cache = vi.hoisted(() => ({ clear: vi.fn(async () => undefined as unknown) }));
vi.mock('@/lib/offline-read-cache', () => ({ clearOfflineReadCacheWithin: cache.clear }));

import { signOut } from '@/app/data/sign-out';

beforeEach(() => vi.clearAllMocks());

describe('a sign-out with whileVisible', () => {
  it('aborted while it prepares: no request, and it says so', async () => {
    const page = new AbortController();
    cache.clear.mockImplementationOnce(async () => page.abort());
    expect(await signOut({ scope: 'local', whileVisible: page.signal })).toBe(false);
    expect(sb.signOut).not.toHaveBeenCalled();
  });

  it('control: not aborted, it signs out', async () => {
    expect(await signOut({ scope: 'local', whileVisible: new AbortController().signal })).toBe(true);
    expect(sb.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('control: a pressed sign-out is never held back', async () => {
    expect(await signOut()).toBe(true);
    expect(sb.signOut).toHaveBeenCalledTimes(1);
  });
});
