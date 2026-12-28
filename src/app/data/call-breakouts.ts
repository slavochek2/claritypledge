/**
 * @file call-breakouts.ts
 * @description P1908: what a press does on the server for a call's breakout rooms. The host's four answer with the new copy
 * of the rooms, so the presser's screen does not wait for the chat's channel. One request per press, no retry.
 */
import { supabase } from '@/lib/supabase';
import { noteServerTime, readBreakout, type Breakout } from '@/lib/calls/breakout';

/** upgrade: the call is held to a Free plan. already_open / closed: someone (or the clock) was first. */
export type BreakoutRefusal = 'not_host' | 'upgrade' | 'already_open' | 'closed' | 'failed';
export type BreakoutResult = { ok: true; breakout: Breakout | null } | { ok: false; reason: BreakoutRefusal };

const REFUSALS: Record<string, BreakoutRefusal> = { '42501': 'not_host', CC030: 'upgrade', CC041: 'already_open', CC040: 'closed' };

async function hostRpc(name: string, args: Record<string, unknown>): Promise<BreakoutResult> {
  try {
    const { data, error } = await supabase.rpc(name as never, args as never);
    if (error) return { ok: false, reason: REFUSALS[error.code ?? ''] ?? 'failed' };
    const breakout = readBreakout(data);
    if (breakout) noteServerTime(breakout.at);
    return { ok: true, breakout };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** Who goes where: an index into the rooms sent beside it, or null for the main call. */
export type BreakoutPlaces = Record<string, number | null>;

/** `choose`: people may join any room themselves. */
export const openBreakouts = (callId: string, rooms: { name: string }[], people: BreakoutPlaces, seconds: number | null, choose: boolean) =>
  hostRpc('chat_call_breakout_open', { p_call: callId, p_rooms: rooms, p_people: people, p_seconds: seconds, p_choose: choose });

/** `people`: only those the host moved. `timer`: undefined leaves it, null takes it away, a number of seconds sets it from now. */
export const editBreakouts = (callId: string, rooms: { id: string | null; name: string }[], people: BreakoutPlaces, timer: number | null | undefined) =>
  hostRpc('chat_call_breakout_edit', { p_call: callId, p_rooms: rooms, p_people: people, p_timer: timer !== undefined, p_seconds: timer ?? null });

export const closeBreakouts = (callId: string, now: boolean) => hostRpc('chat_call_breakout_close', { p_call: callId, p_now: now });
export const chooseBreakouts = (callId: string, on: boolean) => hostRpc('chat_call_breakout_choose', { p_call: callId, p_on: on });

async function ownRpc(name: string, args: Record<string, unknown>): Promise<boolean> {
  try {
    const { error } = await supabase.rpc(name as never, args as never);
    return !error;
  } catch {
    return false;
  }
}

/** Not now: the invitation stays away until the host gives another room. */
export const dismissBreakoutPrompt = (callId: string) => ownRpc('chat_call_breakout_prompt', { p_call: callId });
/** The person pressed Leave. A host who leaves closes the rooms 30 seconds later. `seat`: the pass this page is in on; one
 *  overtaken by a later pass (a quick Rejoin, another device) changes nothing. */
export const tellServerLeft = (callId: string, seat: number | null) => ownRpc('chat_call_leave', { p_call: callId, p_seat: seat });
