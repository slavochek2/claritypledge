/**
 * @file profile-language.tsx
 * @description P1945 A7: a member's language is also on their profile, where the server reads it (push, AI answers).
 *
 * On sign-in: a language chosen on this device goes to the profile; else the profile's language is taken over by this
 * device; else the detected one is written. Afterwards every change on this device is written. One request when there is
 * something to say, none otherwise: `cp_language_saved` remembers what this device last agreed with whose profile.
 * A guest of a meeting has no profile of their own to keep it on: their choice stays on the device.
 */
import { useEffect } from 'react';
import { useAuth } from '@/auth';
import { isHeldSession } from '@/app/data/guest-account';
import { supabase } from '@/lib/supabase';
import { chooseLanguage, effectiveLanguage, languagesAvailable, readKept, writeKept } from './language-store';
import { SAVED_KEY, languageToSave } from './language-to-save';
import { useOwnLanguage } from './use-language';

interface RpcClient {
  rpc: (fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
}

/** One at a time, in the order they were chosen: two at once could reach the profile the wrong way round. */
let before: Promise<void> = Promise.resolve();

async function agree(userId: string, isCurrent: () => boolean): Promise<void> {
  if (!isCurrent()) return;
  const ask = languageToSave(userId, effectiveLanguage(), readKept(SAVED_KEY));
  if (!ask) return;
  const { data, error } = await (supabase as unknown as RpcClient).rpc('sync_my_language', { p_language: ask.tag, p_chosen: ask.chosen });
  if (error) { console.warn('[i18n] the language was not saved to the profile', error.message); return; } // asked again on the next open or change
  if (typeof data !== 'string' || !isCurrent()) return;
  const agreed = () => writeKept(SAVED_KEY, `${userId} ${data}`);
  if (data === ask.tag) agreed();
  else await chooseLanguage(data, agreed, isCurrent); // signed out while it loads: not the next person's language
}

/** Drawn once, inside the auth provider. Shows nothing. */
export function ProfileLanguage(): null {
  const language = useOwnLanguage();
  const { user, session } = useAuth();
  const userId = languagesAvailable() && user && !isHeldSession(session) ? user.id : null;
  useEffect(() => {
    if (!userId) return;
    let current = true;
    before = before.then(() => agree(userId, () => current)).catch((e: unknown) => console.warn('[i18n] the language was not saved to the profile', e));
    return () => { current = false; };
  }, [userId, language]);
  return null;
}
