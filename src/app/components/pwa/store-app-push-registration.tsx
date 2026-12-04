/**
 * @file store-app-push-registration.tsx
 * @description P1738 Solution 3: inside the store app, registers this phone for the signed-in person.
 * Renders nothing. Outside the store app, or signed out, it does nothing.
 */
import { useEffect } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { registerThisPhone } from '@/lib/push-registration';

export function StoreAppPushRegistration() {
  const { session } = useAuth();
  const userId = session?.user?.id ?? null;
  useEffect(() => {
    void registerThisPhone(userId);
  }, [userId]);
  return null;
}
