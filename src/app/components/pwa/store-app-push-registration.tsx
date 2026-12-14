/**
 * @file store-app-push-registration.tsx
 * @description P1738 Solution 3: inside the store app, registers this phone for the signed-in person,
 * on sign-in and again whenever the app comes back to the screen (registerThisPhone limits that to once
 * a day per account). Renders nothing. Outside the store app, or signed out, it does nothing.
 */
import { useEffect } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { registerThisPhone } from '@/lib/push-registration';
import { isHeldSession } from '@/app/data/guest-account';
import { setAppAccount } from '@/lib/store-app-calls';

export function StoreAppPushRegistration() {
  const { session, isLoading } = useAuth();
  // P1809: a held account is not registered for push or ringing: the server refuses it outside its meeting.
  const userId = isHeldSession(session) ? null : (session?.user?.id ?? null);
  useEffect(() => {
    // While the saved sign-in is still being restored there is no session yet; that is not a sign-out.
    if (isLoading) return;
    // P1738 Part B: the app rings only for the account signed in here; the anon key lets its lock-screen Decline post.
    void setAppAccount(userId, import.meta.env.VITE_SUPABASE_ANON_KEY);
    void registerThisPhone(userId);
    const onVisible = () => { if (!document.hidden) void registerThisPhone(userId); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId, isLoading]);
  return null;
}
