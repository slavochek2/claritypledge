/**
 * @file group-service.ts
 * @description P1800: groups made by people (the P1748 chat kind 'circle'): create with people, add people, rename,
 * remove, and the sentence of a system line. Every call goes through a server function that decides who may do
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

const textCache = new Map<string, Promise<string>>();

/** The sentence of a circle_event system line (the server resolves names when read). Cached per body. */
export function circleEventText(body: string): Promise<string> {
  let hit = textCache.get(body);
  if (!hit) {
    hit = (async () => {
      const { data, error } = await supabase.rpc('circle_event_text', { p_body: body });
      if (error) fail('circle_event_text', error);
      return typeof data === 'string' ? data : '';
    })();
    hit.catch(() => textCache.delete(body));
    textCache.set(body, hit);
  }
  return hit;
}

export interface GroupMember {
  id: string;
  name: string;
  avatarUrl: string | null;
  avatarColor: string | null;
  isHost: boolean;
}
