/**
 * @file call-listening-chat.ts
 * @description P1776: the Listening Game outside events. A person's yes belongs to one dm, group or meeting (circle) chat
 * (`chat_listening_optins`), written only by them through `lg_set_chat_optin`.
 */
import { t } from '@lingui/core/macro';
import { supabase } from '@/lib/supabase';

/**
 * The app switch (rollback strategy): which chat kinds offer the game. The server has its own
 * (`_lg_chat_game_on`); either one off hides or refuses it outside events. Events are always in.
 */
export const LISTENING_GAME_CHAT_KINDS: ReadonlySet<string> = new Set(['dm', 'group', 'circle']);

/** Whether a chat of this kind offers the game. 'mirror' never does. */
export function chatOffersListeningGame(kind: string | null | undefined): boolean {
  return kind === 'event' || (kind != null && LISTENING_GAME_CHAT_KINDS.has(kind));
}

interface RpcClient {
  rpc: (fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: unknown) => {
        eq: (col: string, val: unknown) => { limit: (n: number) => Promise<{ data: unknown; error: { message: string } | null }> };
      };
    };
  };
}
const db = supabase as unknown as RpcClient;

/** Everyone in this chat who said yes (current members only: leaving clears it). */
export async function getChatOptedInUserIds(conversationId: string): Promise<Set<string>> {
  const { data, error } = await db
    .from('chat_listening_optins')
    .select('user_id')
    .eq('conversation_id', conversationId)
    .eq('opted_in', true)
    .limit(1000);
  if (error) throw new Error(error.message);
  return new Set(((data ?? []) as { user_id: string }[]).map((r) => r.user_id).filter(Boolean));
}

export async function setChatOptIn(conversationId: string, optedIn: boolean): Promise<void> {
  const { error } = await db.rpc('lg_set_chat_optin', { p_conversation_id: conversationId, p_opted_in: optedIn });
  if (error) throw new Error(error.message);
}

export interface ChatOptinMember {
  userId: string;
  /** null = has not answered in this chat. */
  optedIn: boolean | null;
  name: string;
  slug: string;
  avatarUrl: string | null;
  avatarColor: string | null;
  hasPledged: boolean;
  earsCount: number;
}

export const CHAT_OPTINS_PAGE = 50;

/** One page of this chat's members and their answers, ordered by id; pass the last id to read the next. */
export async function getChatOptinsPage(conversationId: string, after: string | null = null): Promise<ChatOptinMember[]> {
  const { data, error } = await db.rpc('lg_get_chat_optins', {
    p_conversation_id: conversationId,
    p_after: after,
    p_limit: CHAT_OPTINS_PAGE,
  });
  if (error) throw new Error(error.message);
  return ((data ?? []) as {
    user_id: string; opted_in: boolean | null; name: string | null; slug: string | null;
    avatar_url: string | null; avatar_color: string | null; has_pledged: boolean | null; ears_count: number | null;
  }[]).map((r) => ({
    userId: r.user_id,
    optedIn: r.opted_in,
    name: r.name || t`Member`,
    slug: r.slug ?? '',
    avatarUrl: r.avatar_url,
    avatarColor: r.avatar_color,
    hasPledged: Boolean(r.has_pledged),
    earsCount: r.ears_count ?? 0,
  }));
}
