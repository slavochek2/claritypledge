/**
 * @file store-app-push-registration.tsx
 * @description P1738 Solution 3: inside the store app, registers this phone for the signed-in person,
 * on sign-in and again whenever the app comes back to the screen (registerThisPhone limits that to once
 * a day per account). Renders nothing. Outside the store app, or signed out, it does nothing.
 */
import { useEffect } from 'react';
import { useAuth } from '@/auth/AuthContext';
import { onBeforeSignOut, signOutUnsettled } from '@/app/data/before-sign-out';
import { registerThisPhone } from '@/lib/push-registration';
import { isHeldSession } from '@/app/data/guest-account';
import { setAppAccount, tellAppLanguage } from '@/lib/store-app-calls';
import { useOwnLanguage } from '@/i18n/use-language';

export function StoreAppPushRegistration() {
  const language = useOwnLanguage(); // not the English of a signed text someone looks at
  const { session, isLoading } = useAuth();
  // P1809: a held account is not registered for push or ringing: the server refuses it outside its meeting.
  const userId = isHeldSession(session) ? null : (session?.user?.id ?? null);
  useEffect(() => {
    // While the saved sign-in is still being restored there is no session yet; that is not a sign-out.
    if (isLoading) return;
    // P1738 Part B: the app rings only for the account signed in here; the anon key lets its lock-screen Decline post.
    void setAppAccount(userId, import.meta.env.VITE_SUPABASE_ANON_KEY);
    void registerThisPhone(userId);
    const onVisible = () => {
      if (document.hidden || signOutUnsettled()) return;
      // Again, in case a sign-out that then failed had told the app nobody is signed in (below).
      void setAppAccount(userId, import.meta.env.VITE_SUPABASE_ANON_KEY);
      void registerThisPhone(userId);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId, isLoading]);
  // P1930: told before the network sign-out, so an app closed right after it shows nothing of the person who left.
  useEffect(() => onBeforeSignOut(() => setAppAccount(null, undefined)), []);
  // P1945: said on every page load too: the app may have been installed again since.
  useEffect(() => { void tellAppLanguage(language); }, [language]);
  return null;
}
