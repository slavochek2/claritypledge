/**
 * @file group-service.ts
 * @description P1800: groups made by people (the P1748 chat kind 'circle'): create with people, add people, rename,
 * remove, and the sentences of system lines. Every call goes through a server function that decides who may do
 * what; nothing here decides access.
 */
import type { PostgrestError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import { throwDbError } from './db-error-logger';

/** One person to add, in the order chosen. A handle is carried for a person found by exact @handle. */
export interface GroupPersonInput {
  id: string;
  handle: string | null;
}

export type RefusedReason = 'not_allowed' | 'member' | 'left' | 'too_many' | 'full';
export interface Refused {
  id: string;
  reason: RefusedReason;
}

export interface CreateGroupResult {
  conversationId: string | null;
  refused: Refused[];
}

/** The daily limit of new chats is reached (54000). */
export class GroupLimitError extends Error {
  constructor() {
    super('daily group limit');
    this.name = 'GroupLimitError';
  }
}

function fail(what: string, error: PostgrestError): never {
  if (error.code === '54000') throw new GroupLimitError();
  throwDbError(`group-service.${what}`, error, 'Something went wrong. Please try again.');
}

const refusedFrom = (v: unknown): Refused[] =>
  Array.isArray(v) ? (v as Array<Record<string, unknown>>).map((r) => ({ id: String(r.id), reason: r.reason as RefusedReason })) : [];

const people = (list: GroupPersonInput[]) => list.map((p) => ({ id: p.id, handle: p.handle }));

export async function createGroup(title: string, chosen: GroupPersonInput[]): Promise<CreateGroupResult> {
  const { data, error } = await supabase.rpc('circle_create_group', { p_title: title.trim() || null, p_people: people(chosen) });
  if (error) fail('circle_create_group', error);
  const row = (data ?? {}) as Record<string, unknown>;
  return { conversationId: typeof row.conversation_id === 'string' ? row.conversation_id : null, refused: refusedFrom(row.refused) };
}

export async function addGroupPeople(conversationId: string, chosen: GroupPersonInput[]): Promise<Refused[]> {
  const { data, error } = await supabase.rpc('circle_add_people', { p_conversation: conversationId, p_people: people(chosen) });
  if (error) fail('circle_add_people', error);
  return refusedFrom((data as Record<string, unknown> | null)?.refused);
}

/** Host only. An empty name clears it. */
export async function renameGroup(conversationId: string, title: string): Promise<void> {
  const { error } = await supabase.rpc('circle_rename', { p_conversation: conversationId, p_title: title.trim() || null });
  if (error) fail('circle_rename', error);
}

/** Host only. */
export async function removeFromGroup(conversationId: string, profileId: string): Promise<void> {
  const { error } = await supabase.rpc('circle_remove', { p_conversation: conversationId, p_profile: profileId });
  if (error) fail('circle_remove', error);
}

/** How many people can be chosen before a group exists: the call limit minus the creator (the server's cap). */
export async function getGroupFreePlaces(): Promise<number> {
  const { data, error } = await supabase.rpc('circle_group_free_places');
  if (error) fail('circle_group_free_places', error);
  return typeof data === 'number' ? data : 0;
}

interface CircleEventBody {
  e?: string;
  actor?: string;
  target?: string;
  title?: string | null;
}

function parseCircleEvent(body: string): CircleEventBody | null {
  try {
    const j: unknown = JSON.parse(body);
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as CircleEventBody) : null;
  } catch {
    return null;
  }
}

/**
 * The sentences of many circle_event lines in ONE profiles read (mirrors circle_event_text on the server). Names are
 * read now, so an erased or missing profile reads "Someone". A body that is not a known event is left out.
 */
export async function circleEventTexts(bodies: string[]): Promise<Map<string, string>> {
  const parsed = new Map<string, CircleEventBody>();
  const ids = new Set<string>();
  for (const body of new Set(bodies)) {
    const j = parseCircleEvent(body);
    if (!j) continue;
    parsed.set(body, j);
    for (const id of [j.actor, j.target]) if (typeof id === 'string') ids.add(id);
  }
  const names = new Map<string, string>();
  if (ids.size > 0) {
    const { data, error } = await supabase.from('profiles').select('id, name').in('id', [...ids]);
    if (error) fail('circle_event_names', error);
    for (const r of (data ?? []) as Array<{ id: string; name: string | null }>) {
      const n = r.name?.trim();
      if (n) names.set(r.id, n);
    }
  }
  const nameOf = (id: string | undefined) => (id && names.get(id)) || 'Someone';
  const out = new Map<string, string>();
  for (const [body, j] of parsed) {
    const actor = nameOf(j.actor);
    const text =
      j.e === 'added' ? `${actor} added ${nameOf(j.target)}`
      : j.e === 'left' ? `${actor} left`
      : j.e === 'removed' ? `${actor} removed ${nameOf(j.target)}`
      : j.e === 'renamed' ? `${actor} renamed the group to ${j.title ?? ''}`
      : j.e === 'unnamed' ? `${actor} removed the group name`
      : null;
    if (text) out.set(body, text);
  }
  return out;
}

/** P1837: who made the group (the one creator who manages it); null when unknown. Callers treat a failure as "no label". */
export async function getGroupCreator(conversationId: string): Promise<string | null> {
  const { data, error } = await supabase.from('chat_conversations').select('created_by').eq('id', conversationId).maybeSingle();
  if (error) throw error;
  const id = (data as { created_by?: string | null } | null)?.created_by;
  return typeof id === 'string' ? id : null;
}

export interface GroupMember {
  id: string;
  name: string;
  avatarUrl: string | null;
  avatarColor: string | null;
  isHost: boolean;
}
