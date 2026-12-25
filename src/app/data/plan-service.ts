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

/** P1894: the subscription behind Premium. `until` is the end of what is paid; `continues` is false once the person cancelled. */
export interface Billing {
  until: string;
  continues: boolean;
  /** The three months of Guided start: its Premium is the only subscription Stripe reports as a trial. */
  guided: boolean;
  period: 'monthly' | 'yearly';
}

/** The person's paid-up subscription, or null: none, Premium given by hand, or a payment that is overdue (no day to promise). */
export async function fetchBilling(userId: string): Promise<Billing | null> {
  const { data, error } = await supabase
    .from('user_plans')
    .select('status, billing_interval, current_period_end, cancel_at_period_end')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data?.current_period_end || (data.status !== 'trialing' && data.status !== 'active')) return null;
  return {
    until: data.current_period_end,
    continues: !data.cancel_at_period_end,
    guided: data.status === 'trialing',
    period: data.billing_interval === 'year' ? 'yearly' : 'monthly',
  };
}

export async function fetchCallPlanState(conversationId: string): Promise<CallPlanState> {
  const { data, error } = await supabase.rpc('chat_call_plan_state', { p_conversation: conversationId });
  if (error) throw new Error(error.message);
  return (data as CallPlanState | null) ?? {};
}
