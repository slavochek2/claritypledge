/**
 * P1738 review round 13: while the saved sign-in is still being restored, the app has no session yet.
 * That must not count as a sign-out, or every cold start would register the phone again.
 */
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';

const registerThisPhone = vi.hoisted(() => vi.fn(async () => 'skipped'));
const auth = vi.hoisted(() => ({ value: { session: null as null | { user: { id: string } }, isLoading: true } }));
vi.mock('@/lib/push-registration', () => ({ registerThisPhone }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => auth.value }));

import { StoreAppPushRegistration } from '@/app/components/pwa/store-app-push-registration';

describe('StoreAppPushRegistration', () => {
  it('does nothing while the sign-in is restoring, then registers for the restored account', () => {
    const r = render(<StoreAppPushRegistration />);
    expect(registerThisPhone).not.toHaveBeenCalled();
    auth.value = { session: { user: { id: 'user-1' } }, isLoading: false };
    r.rerender(<StoreAppPushRegistration />);
    expect(registerThisPhone).toHaveBeenCalledTimes(1);
    expect(registerThisPhone).toHaveBeenCalledWith('user-1');
  });
});
