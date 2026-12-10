/**
 * @file email-preferences-service.ts
 * @description P1815: which notification emails a person gets. Reads the stop rows and muted chats
 * (RLS: the owner reads and deletes their own rows) and calls the `email-preferences` edge function
 * (signed in) and the `email-stop` edge function (the link in an email, no sign-in).
 * A row in `email_kind_stops` means that kind is OFF.
 */
import { supabase } from '@/lib/supabase';
import { throwDbError } from './db-error-logger';

export type EmailPreference = 'messages' | 'event_reminders';

export const EMAIL_PREFERENCES: readonly EmailPreference[] = ['messages', 'event_reminders'];

export interface MutedChat {
  conversationId: string;
}

/** The kinds this person has stopped. */
export async function getStoppedEmailKinds(profileId: string): Promise<EmailPreference[]> {
  const { data, error } = await supabase
    .from('email_kind_stops')
    .select('preference')
    .eq('profile_id', profileId);
  if (error) throwDbError('getStoppedEmailKinds', error, 'Could not read your email settings');
  return (data ?? [])
    .map((row) => row.preference as string)
    .filter((p): p is EmailPreference => (EMAIL_PREFERENCES as readonly string[]).includes(p));
}

/** Both directions go through the edge function: turning a kind off also withdraws queued mail. */
export async function setEmailPreference(preference: EmailPreference, enabled: boolean): Promise<void> {
  const { data, error } = await supabase.functions.invoke('email-preferences', {
    body: { action: 'set', preference, enabled },
  });
  if (error || !data?.ok) {
    throw new Error(error?.message ?? 'Could not save the email preference');
  }
}

export async function getMutedChats(profileId: string): Promise<MutedChat[]> {
  const { data, error } = await supabase
    .from('chat_alert_mutes')
    .select('conversation_id')
    .eq('profile_id', profileId);
  if (error) throwDbError('getMutedChats', error, 'Could not read your muted chats');
  return (data ?? []).map((row) => ({ conversationId: row.conversation_id as string }));
}

export async function unmuteChat(profileId: string, conversationId: string): Promise<void> {
  const { error } = await supabase
    .from('chat_alert_mutes')
    .delete()
    .eq('profile_id', profileId)
    .eq('conversation_id', conversationId);
  if (error) throwDbError('unmuteChat', error, 'Could not unmute that chat');
}

export interface StopDescription {
  preferences: { key: EmailPreference; stopped: boolean }[];
  chats: { id: string; title: string }[];
}

export type DescribeStopResult = { ok: true; description: StopDescription } | { ok: false; reason: 'expired' };

export type StopResult =
  | { ok: true; stopped: string[]; muted: string[] }
  | { ok: false; reason: 'expired' };

/** Changes nothing server-side: it only says what the link would offer. */
export async function describeEmailStop(t: string): Promise<DescribeStopResult> {
  const { data, error } = await supabase.functions.invoke('email-stop', { body: { t, action: 'describe' } });
  if (error) throw new Error(error.message);
  if (!data?.ok) return { ok: false, reason: 'expired' };
  return {
    ok: true,
    description: { preferences: data.preferences ?? [], chats: data.chats ?? [] },
  };
}

/** Only ever called from a press of the button. A used or expired link comes back as `expired`. */
export async function stopEmails(t: string, preferences: string[], chats: string[]): Promise<StopResult> {
  const { data, error } = await supabase.functions.invoke('email-stop', {
    body: { t, action: 'stop', preferences, chats },
  });
  if (error) throw new Error(error.message);
  if (!data?.ok) return { ok: false, reason: 'expired' };
  return { ok: true, stopped: data.stopped ?? [], muted: data.muted ?? [] };
}

/** P1815: this person's own Ghost newsletter subscription. member=false → Settings hides the switch. */
export type NewsletterStatus = { member: false } | { member: true; subscribed: boolean };

async function callNewsletter(body: Record<string, unknown>): Promise<NewsletterStatus> {
  const { data, error } = await supabase.functions.invoke('newsletter-subscription', { body });
  if (error || typeof data?.member !== 'boolean') throw new Error(error?.message ?? 'Could not reach the newsletter');
  return data.member ? { member: true, subscribed: data.subscribed === true } : { member: false };
}

export const getNewsletterStatus = () => callNewsletter({ action: 'get' });
export const setNewsletterSubscribed = (subscribed: boolean) => callNewsletter({ action: 'set', subscribed });
