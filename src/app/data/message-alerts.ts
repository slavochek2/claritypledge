/**
 * P1810: message alerts by email, client side. Records "this person opened Clarity" (the visit that resets the alert ladder)
 * and reads / writes the per-chat mute rows (chat_alert_mutes: one row = alerts muted for that chat in every channel).
 */
import { supabase } from '@/lib/supabase';

const VISIT_KEY = 'cp:p1810:last-visit-ping';
/** The server throttles to one write per 5 minutes; the browser asks at most once per 2, so a click from an alert email soon after a page load is not swallowed. */
export const VISIT_PING_INTERVAL_MS = 2 * 60 * 1000;

function readLastPing(key: string): number {
  try {
    const raw = localStorage.getItem(key);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeLastPing(key: string, at: number): void {
  try {
    localStorage.setItem(key, String(at));
  } catch {
    // Storage unavailable: the server throttle still holds.
  }
}

/** In-flight visit pings, one per person: a call for one person never joins another person's request. */
const visitsInFlight = new Map<string, Promise<void>>();

/**
 * Tells the server this signed-in person opened Clarity. Never throws; a signed-out call is a no-op. Calls for the same person
 * that overlap share one request (focus and visibilitychange fire back to back). `forUserId` is the person the caller saw signed
 * in; when the session has moved to someone else by the time it is read, nothing is sent.
 */
export function noteClarityVisit(forUserId?: string): Promise<void> {
  const slot = forUserId ?? '';
  const running = visitsInFlight.get(slot);
  if (running) return running;
  const p = sendClarityVisit(forUserId).finally(() => {
    if (visitsInFlight.get(slot) === p) visitsInFlight.delete(slot);
  });
  visitsInFlight.set(slot, p);
  return p;
}

async function sendClarityVisit(forUserId?: string): Promise<void> {
  try {
    const { data } = await supabase.auth.getSession();
    const userId = data.session?.user?.id;
    if (!data.session || !userId) return;
    if (forUserId && userId !== forUserId) return; // the person changed meanwhile: their own call will record it
    const key = `${VISIT_KEY}:${userId}`; // per person: a second person on this browser still pings
    const now = Date.now();
    const last = readLastPing(key);
    if (last && now >= last && now - last < VISIT_PING_INTERVAL_MS) return;
    const { error } = await supabase.rpc('note_clarity_visit');
    if (error) {
      console.warn('note_clarity_visit failed', error.message);
      return; // a failed ping must not start the throttle
    }
    writeLastPing(key, now);
  } catch (e) {
    console.warn('note_clarity_visit failed', e);
  }
}

/** The ids of the chats this person muted. Row-level security limits the read to their own rows. */
export async function fetchMyAlertMutes(): Promise<Set<string>> {
  const { data, error } = await supabase.from('chat_alert_mutes').select('conversation_id');
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((r: { conversation_id: string }) => r.conversation_id));
}

/** Mutes or unmutes alerts for one chat. Muting twice is fine (a duplicate-key conflict is ignored). */
export async function setChatAlertsMuted(conversationId: string, muted: boolean): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const profileId = data.session?.user?.id;
  if (!profileId) throw new Error('Not signed in');
  if (muted) {
    const { error } = await supabase.from('chat_alert_mutes').insert({ profile_id: profileId, conversation_id: conversationId });
    if (error && error.code !== '23505') throw new Error(error.message);
  } else {
    const { error } = await supabase.from('chat_alert_mutes').delete().eq('profile_id', profileId).eq('conversation_id', conversationId);
    if (error) throw new Error(error.message);
  }
}
