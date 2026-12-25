/**
 * @file google-sign-in.ts
 * @description "Continue with Google": the browser leaves for Google and comes back to /auth/callback.
 */
import type { AuthError } from '@supabase/supabase-js';
import { rememberGoogleIntent } from '@/auth/sign-in-intent';
import { leaveForGoogle } from '@/lib/google-return';
import { supabase } from '@/lib/supabase';

/**
 * P63/P64: Initiates Google OAuth sign-in flow.
 * User will be redirected to Google's consent screen, then back to /auth/callback.
 * The AuthCallbackPage will handle profile creation/update with Google avatar.
 * @param source - The source of the auth request: 'login', 'signup', or 'pledge'
 * @returns A promise that resolves when the OAuth redirect is initiated.
 */
export async function signInWithGoogle(
  source?: 'login' | 'signup' | 'pledge',
  options?: { redirect?: string; action?: string; extraParams?: Record<string, string>; to?: string }
): Promise<{ error: AuthError | null }> {
  const params = new URLSearchParams();
  if (source) params.set('source', source);
  if (options?.redirect) params.set('redirect', options.redirect);
  if (options?.action) params.set('action', options.action);
  // P458: Forward auth-gate params (pointId, position, pointTitle) through callback URL
  for (const [key, value] of Object.entries(options?.extraParams ?? {})) params.set(key, value);

  const queryString = params.toString();
  const redirectUrl = `${window.location.origin}${options?.to ?? '/auth/callback'}${queryString ? `?${queryString}` : ''}`;

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: redirectUrl,
      skipBrowserRedirect: true, // P1913: leaveForGoogle leaves, so Back after sign-in skips Google's pages
      queryParams: {
        // Let user pick account but skip consent if already granted
        prompt: 'select_account',
      },
    },
  });
  if (!error && data?.url) {
    // P1923: the callback does what was asked only for a sign-in started here
    rememberGoogleIntent(params, (await supabase.auth.getSession()).data.session);
    leaveForGoogle(data.url);
  }
  return { error };
}
