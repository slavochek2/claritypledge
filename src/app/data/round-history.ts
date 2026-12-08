/**
 * @file round-history.ts
 * @description P1778: the signed-in user's listening rounds, newest first, for Session History (/sessions).
 * One server function does the filtering and the readability checks; this module pages it and shapes the rows.
 */
import { supabase } from '@/lib/supabase';

export const ROUND_HISTORY_PAGE_SIZE = 50;

export interface RoundHistoryItem {
  roundId: string;
  conversationId: string;
  threadRootId: string | null;
  /** The round's created_at (ISO). */
  date: string;
  role: 'speaker' | 'listener';
  otherName: string;
  chatName: string | null;
  /** Null when the topic is unreadable to this user or the round had none. */
  topicText: string | null;
  /** Null when the round ended without numbers. */
  finalNumber: number | null;
}

interface RoundHistoryRow {
  round_id: string;
  conversation_id: string;
  thread_root_id: string | null;
  created_at: string;
  role: 'speaker' | 'listener';
  other_name: string;
  chat_name: string | null;
  topic_text: string | null;
  final_number: number | null;
}

interface RoundHistoryClient {
  rpc: (fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
}
const untypedSupabase = supabase as unknown as RoundHistoryClient;

/** The keyset cursor for the next page: the last row's created_at and round id. */
export interface RoundHistoryCursor {
  at: string;
  id: string;
}

export function roundHistoryCursor(item: RoundHistoryItem): RoundHistoryCursor {
  return { at: item.date, id: item.roundId };
}

/** One page of rounds, newest first. Throws on any error so the page shows its error state, never an empty list. */
export async function fetchRoundHistory(before?: RoundHistoryCursor): Promise<{ items: RoundHistoryItem[]; hasMore: boolean }> {
  const { data, error } = await untypedSupabase.rpc('lg_get_my_round_history', {
    p_before_at: before?.at ?? null,
    p_before_id: before?.id ?? null,
    p_limit: ROUND_HISTORY_PAGE_SIZE,
  });
  if (error) throw new Error(error.message);
  if (!Array.isArray(data)) throw new Error('lg_get_my_round_history returned no rows array');
  const items = (data as RoundHistoryRow[]).map((r) => ({
    roundId: r.round_id,
    conversationId: r.conversation_id,
    threadRootId: r.thread_root_id,
    date: r.created_at,
    role: r.role,
    otherName: r.other_name,
    chatName: r.chat_name,
    topicText: r.topic_text,
    finalNumber: r.final_number,
  }));
  return { items, hasMore: items.length === ROUND_HISTORY_PAGE_SIZE };
}

/** Where a round lives: its thread in the chat when it has one, else the chat. */
export function roundHref(item: Pick<RoundHistoryItem, 'conversationId' | 'threadRootId'>): string {
  return item.threadRootId
    ? `/chats/c/${item.conversationId}/t/${item.threadRootId}`
    : `/chats/c/${item.conversationId}`;
}
