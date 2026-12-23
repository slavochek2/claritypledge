/**
 * @file plan-service.ts
 * @description P1822: the two plan reads the client makes. `my_plan()` is the signed-in person's plan and usage;
 * `chat_call_plan_state(conversation)` is, for someone in the running call of a chat, whether the host is on a limited
 * plan and whose grace is counting down. The database decides every limit; this only reads the answers.
 */
import { supabase } from '@/lib/supabase';

export interface MyPlan {
  plan: 'free' | 'premium';
  enforced: boolean;
  mirror_used: number;
  mirror_limit: number;
  /** P1892: true when the Mirror limit does not apply to this account. */
  mirror_unlimited: boolean;
  /** P1892: hours of meetings hosted this month, transcription included, in whole minutes. */
  meeting_minutes_used: number;
  meeting_minutes_limit: number;
  meeting_unlimited: boolean;
  /** ISO timestamp: the 1st of the next UTC month. */
  renews_at: string | null;
  /** null on Premium. */
  call_minutes_limit: number | null;
  /** null on Premium. */
  people_per_call_limit: number | null;
}

export interface CallGraceEntry {
  user_id: string;
  name: string;
  /** ISO timestamp: when this person's grace in the call ends. */
  until: string;
}

/** `{}` (every field absent) when the caller is not in a running call of the chat. */
export interface CallPlanState {
  is_host?: boolean;
  host_limited?: boolean;
  /** ISO timestamp of the call's end. */
  ends_at?: string | null;
  grace?: CallGraceEntry[];
}

export async function fetchMyPlan(): Promise<MyPlan | null> {
  const { data, error } = await supabase.rpc('my_plan');
  if (error) throw new Error(error.message);
  return (data as MyPlan | null) ?? null;
}

export async function fetchCallPlanState(conversationId: string): Promise<CallPlanState> {
  const { data, error } = await supabase.rpc('chat_call_plan_state', { p_conversation: conversationId });
  if (error) throw new Error(error.message);
  return (data as CallPlanState | null) ?? {};
}
