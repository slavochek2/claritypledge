/**
 * @file push-registration.ts
 * @description P1738 Solution 3: inside the store app, a signed-in person's phone registers its push token,
 * so a call can reach it later (Part B sends). Only when notifications are allowed (Android issues a token
 * even without permission); with them off, the phone's token is unregistered instead. The server ties the
 * row to this sign-in session, re-points a token another account held, and drops rows whose session ended.
 *
 * P1930: a phone says what it can do: ring, and show message notifications. Either is enough to register it.
 *
 * Every open asks the app (on the phone, no server call) for its token and whether notifications are on.
 * A server call is made only when the account, the token or that answer changed, or once a day. What was
 * last sent is kept in localStorage, so a reload does not send again. Never from a hidden page, one call at
 * a time. After a failure the wait is five minutes, doubling with each further failure up to six hours, plus a
 * random extra of up to a fifth (so many phones do not retry together), never over six hours, also across reloads.
 */
import { supabase } from '@/lib/supabase';
import { getStoreAppInfo } from '@/lib/store-app';
import { afterFailure, inFailureWait } from '@/lib/registration-backoff';
export { RETRY_AFTER_MS, RETRY_MAX_MS } from '@/lib/registration-backoff';

type AppInfo = { version?: unknown; notificationsEnabled?: unknown; canRing?: unknown; canMessage?: unknown; token?: unknown };
type StoreShell = { getInfo?: (opts: { token: boolean }) => Promise<AppInfo> };

export type RegisterResult = 'registered' | 'unregistered' | 'already' | 'skipped' | 'failed';

/** Re-register after this long, so a phone left open keeps its row fresh. */
export const REREGISTER_AFTER_MS = 24 * 60 * 60 * 1000;

const STORAGE_KEY = 'cp_push_registration';
/** How long a lookup may be running before another page asks again. */
const LOOKUP_GRACE_MS = 60 * 1000;

/** What this phone can do now. `messages` is null in an app version that knows nothing of them (P1930). */
type Can = { rings: boolean; messages: boolean | null };
/** The last server call that worked (who, which token, registered or not and for what, when) and the last failure. */
type Sent = { userId: string; token: string; registered: boolean; rings?: boolean; messages?: boolean | null; at: number };
type Memory = { sent: Sent | null; failedAt: number; failures: number; waitMs: number; askedAt?: number };

/** Used when storage is unavailable, so the limits still hold for this page load. */
let fallback: Memory | null = null;

function readMemory(): Memory {
  if (fallback) return fallback;
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Memory> | null;
    const s = v?.sent;
    const sent = s && typeof s.userId === 'string' && typeof s.token === 'string' && typeof s.registered === 'boolean' && typeof s.at === 'number' ? s : null;
    const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
    return { sent, failedAt: num(v?.failedAt, -Infinity), failures: num(v?.failures, 0), waitMs: num(v?.waitMs, 0), askedAt: num(v?.askedAt, -Infinity) };
  } catch {
    return { sent: null, failedAt: -Infinity, failures: 0, waitMs: 0 };
  }
}

function writeMemory(m: Memory): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(m));
    fallback = null; // storage works again: it is the one record
  } catch {
    fallback = m; // storage unavailable: this page load still limits itself
  }
}

let running: Promise<RegisterResult> | null = null;
/** Who is signed in right now. Work started for someone else sends nothing and records nothing. */
let currentUser: string | null = null;

/** Called on every sign-in change and every time the app comes back to the screen. */
export function registerThisPhone(userId: string | null, now: number = Date.now()): Promise<RegisterResult> {
  currentUser = userId;
  if (!userId) {
    writeMemory({ ...readMemory(), sent: null }); // signed out: the next sign-in, even to the same account, registers again
    return Promise.resolve('skipped');
  }
  return schedule(now);
}

/** One attempt at a time; a request that arrives meanwhile runs after it, for whoever is signed in then. */
function schedule(now: number): Promise<RegisterResult> {
  if (running) return running.then(() => (currentUser ? schedule(Date.now()) : 'skipped'));
  const userId = currentUser as string;
  running = attempt(userId, now).finally(() => { running = null; });
  return running;
}

/** The app's push token and settings, or null when the app refuses (not the trusted page), has no bridge or no token. */
async function askAppForToken(): Promise<AppInfo & { token: string } | null> {
  const shell = (window as unknown as { Capacitor?: { Plugins?: { StoreShell?: StoreShell } } }).Capacitor?.Plugins?.StoreShell;
  try {
    const info = await shell?.getInfo?.({ token: true });
    return info && typeof info.token === 'string' && info.token ? { ...info, token: info.token } : null;
  } catch {
    return null;
  }
}

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

/** A record from before P1930 has no abilities: it stood for ringing alone. */
function sameAsSent(sent: Sent | null, userId: string, token: string, can: Can, now: number): boolean {
  return !!sent && now >= sent.at && sent.userId === userId && sent.token === token && now - sent.at < REREGISTER_AFTER_MS
    && (sent.rings ?? sent.registered) === can.rings && (sent.messages ?? null) === can.messages;
}

function recordFailure(now: number): 'failed' {
  const m = readMemory();
  writeMemory({ ...m, ...afterFailure(m, now) });
  return 'failed';
}

/**
 * Part B builds report canRing (receive calls on, notifications on, full-screen alert allowed): a phone that cannot
 * ring is not registered for calls, so a caller is never told it rang. Part A builds report only notifications.
 */
function abilities(info: AppInfo): Can {
  return {
    rings: typeof info.canRing === 'boolean' ? info.canRing : info.notificationsEnabled === true,
    messages: typeof info.canMessage === 'boolean' ? info.canMessage : null,
  };
}

/** The server call for what this phone can do now: register it, or remove the token last registered. */
async function tellServer(info: AppInfo & { token: string }, can: Can, register: boolean, lastSent: Sent | null) {
  // With notifications off, the token to remove is the one last registered (Firebase may have rotated it).
  if (!register) return supabase.rpc('unregister_push_token', { p_token: lastSent?.registered ? lastSent.token : info.token });
  // An older app says nothing of messages; the server's defaults then mean "rings, no messages".
  const abilityArgs = can.messages === null ? {} : { p_rings: can.rings, p_messages: can.messages };
  return supabase.rpc('register_push_token', { p_token: info.token, p_shell: 'capacitor', p_app_version: typeof info.version === 'string' ? info.version : null, ...abilityArgs });
}

async function attempt(userId: string, now: number): Promise<RegisterResult> {
  // A failure is recorded at the time it happened, not when the attempt began (the lookup and call can be slow).
  const started = Date.now();
  const failedNow = () => now + (Date.now() - started);
  const app = getStoreAppInfo();
  if (!app || app.shell !== 'capacitor' || pageHidden()) return 'skipped';
  // After a failure, wait before anything else, the token lookup included (it can reach Firebase).
  if (inFailureWait(readMemory(), now)) return 'skipped';
  // A lookup started by a page that was then reloaded may still be running: leave it a minute before asking again.
  const askedAt = readMemory().askedAt ?? -Infinity;
  if (askedAt <= now && now - askedAt < LOOKUP_GRACE_MS) return 'skipped';
  writeMemory({ ...readMemory(), askedAt: now });
  const info = await askAppForToken();
  writeMemory({ ...readMemory(), askedAt: -Infinity }); // the lookup finished
  // The person may have signed out, switched account or left the app while the app answered.
  // No token (Firebase unreachable, or the app refused): waits like a failed server call, even if the app was
  // put away or the account changed meanwhile. The wait belongs to the phone, not to an account.
  if (!info) return recordFailure(failedNow());
  if (currentUser !== userId || pageHidden()) return 'skipped';
  const can = abilities(info);
  const wantRegistered = can.rings || can.messages === true;
  const memory = readMemory();
  if (sameAsSent(memory.sent, userId, info.token, can, now)) return 'already';
  const { error } = await tellServer(info, can, wantRegistered, memory.sent);
  if (error) return recordFailure(failedNow()); // the phone's wait, whoever is signed in now
  if (currentUser !== userId) return wantRegistered ? 'registered' : 'unregistered';
  writeMemory({ sent: { userId, token: info.token, registered: wantRegistered, rings: can.rings, messages: can.messages, at: now }, failedAt: -Infinity, failures: 0, waitMs: 0 });
  return wantRegistered ? 'registered' : 'unregistered';
}

/** A reload: module state is new, storage is kept. */
export function __resetPushRegistrationKeepStorageForTests(): void {
  running = null;
  currentUser = null;
  fallback = null;
}

export function __resetPushRegistrationForTests(): void {
  running = null;
  currentUser = null;
  fallback = null;
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
