/**
 * @file meeting-people-service.ts
 * @description P1820: the host adds a person to a meeting directly (Add people), and members read who is in it.
 * The server decides who may be added (supabase/migrations/20261209161925_p1820_meeting_add_person.sql).
 */
import type { PostgrestError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { throwDbError } from './db-error-logger';

/** circle_add_person. The UI shows every result but ok and member as "{name} can't be added". */
export type AddPersonResult = 'ok' | 'member' | 'blocked' | 'left' | 'full' | 'too_many' | 'not_allowed';

const RESULTS: readonly AddPersonResult[] = ['ok', 'member', 'blocked', 'left', 'full', 'too_many', 'not_allowed'];

function fail(what: string, error: PostgrestError): never {
  throwDbError(`meeting-people-service.${what}`, error, "Couldn't reach the meeting. Please try again.");
}

/** People Add people never offers (the admin, whom the New message search lists for everyone). */
export async function getNeverAddedIds(): Promise<string[]> {
  const { data, error } = await supabase.rpc('circle_never_added');
  if (error) fail('circle_never_added', error);
  return (data ?? []) as string[];
}

export async function addMeetingPerson(conversationId: string, profileId: string): Promise<AddPersonResult> {
  const { data, error } = await supabase.rpc('circle_add_person', { p_conversation: conversationId, p_profile: profileId });
  if (error) fail('circle_add_person', error);
  return RESULTS.includes(data as AddPersonResult) ? (data as AddPersonResult) : 'not_allowed';
}

/** Profile ids of the people in the meeting now; empty for anyone not in it. */
export async function getMeetingMemberIds(conversationId: string): Promise<string[]> {
  const { data, error } = await supabase.rpc('circle_members', { p_conversation: conversationId });
  if (error) fail('circle_members', error);
  return ((data ?? []) as unknown[]).map((v) =>
    typeof v === 'string' ? v : String((v as Record<string, unknown>).circle_members ?? ''),
  ).filter(Boolean);
}
