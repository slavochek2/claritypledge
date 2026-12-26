/**
 * @file host-controls.ts
 * @description P1865: the browser's side of the host's call controls. One request per press (no retry, spec §4), sent to the
 * call-pass function the way a pass is (the signed-in user's token); and the two reads the screens use: whether this person
 * is the host of a running call (with who was removed from it), and whether the host removed this person.
 * The body names the call and the person, never the chat: a late press never reaches the next call in the same chat.
 */
import { supabase } from '@/lib/supabase';

export type HostAction = 'mute' | 'mute_all' | 'remove' | 'let_in';

/** ok: done. partial: Mute all reached only some people. not_host: the person pressing is no longer the host. failed: anything else. */
export type HostActResult = { outcome: 'ok' | 'partial' | 'not_host' | 'failed'; guest: boolean };

export interface HostView {
  isHost: boolean;
  removed: { id: string; name: string }[];
  /** P1908: breakout rooms can be opened in this call, or its plan does not have them. */
  breakout?: 'ok' | 'upgrade';
}

const NOT_HOST: HostView = { isHost: false, removed: [] };

/** The status of a failed invoke, or null when there was no response (a network error). */
function statusOf(error: { context?: unknown }): number | null {
  const ctx = error.context;
  return ctx instanceof Response ? ctx.status : null;
}

/** The server's reason on a 403 body, or null. */
async function reasonOf(error: { context?: unknown }): Promise<unknown> {
  const ctx = error.context;
  if (!(ctx instanceof Response)) return null;
  try {
    return ((await ctx.clone().json()) as { reason?: unknown } | null)?.reason ?? null;
  } catch {
    return null;
  }
}

/** One attempt, no retry. `target` is absent for mute_all. */
export async function hostAct(input: { action: HostAction; callId: string; target?: string }): Promise<HostActResult> {
  const failed: HostActResult = { outcome: 'failed', guest: false };
  try {
    const token = (await supabase.auth.getSession()).data.session?.access_token ?? null;
    if (!token) return failed;
    const body = input.action === 'mute_all'
      ? { action: input.action, callId: input.callId }
      : { action: input.action, callId: input.callId, target: input.target };
    const { data, error } = await supabase.functions.invoke('call-pass', { body, headers: { Authorization: `Bearer ${token}` } });
    if (error) {
      const status = statusOf(error);
      if (status === 403 && (await reasonOf(error)) === 'not_host') return { outcome: 'not_host', guest: false };
      if (status === 502) return { outcome: 'partial', guest: false };
      return failed;
    }
    const answer = data as { ok?: unknown; guest?: unknown } | null;
    if (answer?.ok !== true) return failed;
    return { outcome: 'ok', guest: answer.guest === true };
  } catch {
    return failed;
  }
}

/** Whether this person is the host of that running call, and who was removed from it. An error reads as not the host. */
export async function readHostView(callId: string): Promise<HostView> {
  try {
    const { data, error } = await supabase.rpc('chat_call_host_view', { p_call: callId });
    if (error || !data || typeof data !== 'object') return NOT_HOST;
    const view = data as { is_host?: unknown; removed?: unknown; breakout?: unknown };
    if (view.is_host !== true) return NOT_HOST;
    const removed = Array.isArray(view.removed)
      ? (view.removed as { id?: unknown; name?: unknown }[])
          .filter((r) => typeof r?.id === 'string')
          .map((r) => ({ id: r.id as string, name: typeof r.name === 'string' ? r.name : '' }))
      : [];
    return { isHost: true, removed, ...(view.breakout === 'ok' || view.breakout === 'upgrade' ? { breakout: view.breakout } : {}) };
  } catch {
    return NOT_HOST;
  }
}

/** True while the host has removed this person from that call. False on any error (today's screens then stay as they are). */
export async function readRemovedMe(callId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc('chat_call_removed_me', { p_call: callId });
    return !error && data === true;
  } catch {
    return false;
  }
}
