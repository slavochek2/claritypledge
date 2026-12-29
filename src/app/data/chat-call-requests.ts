/**
 * P1946: asking someone in a one-to-one chat to call. The database owns every rule (one in 7 days, 200 characters, who may
 * ask); see supabase/migrations/*_p1946_request_a_call.sql.
 */
import { supabase } from '@/lib/supabase';
import { withDeadline } from '@/lib/with-deadline';
import { mapMessageRow, type ChatMessage, type ChatMessageRow } from './chat-mappers';

export interface CallRequestState {
  /** False where a call cannot be asked for at all. */
  offered: boolean;
  /** My last request, while it exists. */
  lastId: string | null;
  /** When I may ask again; null: now. */
  nextAt: string | null;
  /** What rings me with ClarityPledge closed. */
  phone: boolean;
  browsers: number;
  browsersNotIos: number;
  /** A missed call is mailed to me. */
  emails: boolean;
  /** An email about my last request went to the other person. False says nothing about why. */
  emailed: boolean;
  /** Such emails are switched on. Says nothing about whether this person gets one. */
  mailsRequests: boolean;
}

interface StateRow {
  offered: boolean;
  last_id?: string | null;
  next_at?: string | null;
  phone?: boolean;
  browsers?: number;
  browsers_not_ios?: number;
  emails?: boolean;
  emailed?: boolean;
  mails_requests?: boolean;
}

export async function getCallRequestState(conversationId: string): Promise<CallRequestState> {
  const { data, error } = await supabase.rpc('chat_call_request_state', { p_conversation: conversationId });
  if (error) throw new Error(`chat chat_call_request_state failed: ${error.message}`);
  const r = data as StateRow;
  return {
    offered: r.offered === true,
    lastId: r.last_id ?? null,
    nextAt: r.next_at ?? null,
    phone: r.phone === true,
    browsers: r.browsers ?? 0,
    browsersNotIos: r.browsers_not_ios ?? 0,
    emails: r.emails === true,
    emailed: r.emailed === true,
    mailsRequests: r.mails_requests === true,
  };
}

/** A send that gets no answer is given up after this, so the box can say so and offer another try. */
export const REQUEST_TIMEOUT_MS = 10_000;

/** `clientId`: the same on every try of one box, so a lost answer cannot make two requests. */
export async function requestChatCall(input: { conversationId: string; line: string; clientId: string }): Promise<ChatMessage> {
  const send = async () => supabase.rpc('request_chat_call', {
    p_conversation: input.conversationId,
    p_line: input.line,
    p_client_id: input.clientId,
  });
  const { data, error } = await withDeadline(send(), REQUEST_TIMEOUT_MS, 'chat request_chat_call');
  if (error) throw new Error(`chat request_chat_call failed: ${error.message}`);
  return mapMessageRow(data as ChatMessageRow);
}
