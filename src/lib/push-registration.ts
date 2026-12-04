/**
 * @file push-registration.ts
 * @description P1738 Solution 3: inside the store app, a signed-in person's phone registers its push token,
 * so a call can reach it later (Part B sends). Only when notifications are allowed (Android issues a token
 * even without permission); with them off, the phone's token is unregistered instead. The server ties the
 * row to this sign-in session, re-points a token another account held, and drops rows whose session ended.
 *
 * Every open asks the app (on the phone, no server call) whether notifications are on, so turning them off
 * or on in Android settings takes effect at the next open (Solution 5). A server call is made only when that
 * answer changed, after a sign-in, or once a day. Cost (metered-services): never from a hidden page, one call
 * at a time, and after a failure no new call for five minutes.
 */
import { supabase } from '@/lib/supabase';
import { getStoreAppInfo } from '@/lib/store-app';

type AppInfo = { version?: unknown; notificationsEnabled?: unknown; token?: unknown };
type StoreShell = { getInfo?: (opts: { token: boolean }) => Promise<AppInfo> };

export type RegisterResult = 'registered' | 'unregistered' | 'already' | 'skipped' | 'failed';

/** Re-register after this long, so a phone left open keeps its row fresh. */
export const REREGISTER_AFTER_MS = 24 * 60 * 60 * 1000;
/** After a failed server call, wait this long before the next one. */
export const RETRY_AFTER_MS = 5 * 60 * 1000;

/** The last server call that worked, for whom, and what it said. */
let done: { userId: string; at: number; registered: boolean } | null = null;
let lastFailureAt = -Infinity;
let running: Promise<RegisterResult> | null = null;
/** Who is signed in right now. Work started for someone else sends nothing. */
let currentUser: string | null = null;

/** Called on every sign-in change and every time the app comes back to the screen. */
export function registerThisPhone(userId: string | null, now: number = Date.now()): Promise<RegisterResult> {
  currentUser = userId;
  if (!userId) {
    done = null; // signed out: the next sign-in, even to the same account, registers again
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

async function attempt(userId: string, now: number): Promise<RegisterResult> {
  const app = getStoreAppInfo();
  if (!app || app.shell !== 'capacitor' || pageHidden()) return 'skipped';
  const info = await askAppForToken();
  // The person may have signed out, switched account or left the app while the app answered.
  if (!info || currentUser !== userId || pageHidden()) return 'skipped';
  const wantRegistered = info.notificationsEnabled === true;
  const unchanged = done && done.userId === userId && done.registered === wantRegistered && now - done.at < REREGISTER_AFTER_MS;
  if (unchanged) return 'already';
  if (now - lastFailureAt < RETRY_AFTER_MS) return 'skipped';
  const { error } = wantRegistered
    ? await supabase.rpc('register_push_token', { p_token: info.token, p_shell: 'capacitor', p_app_version: typeof info.version === 'string' ? info.version : null })
    : await supabase.rpc('unregister_push_token', { p_token: info.token });
  if (error) {
    lastFailureAt = now;
    return 'failed';
  }
  if (currentUser === userId) done = { userId, at: now, registered: wantRegistered };
  return wantRegistered ? 'registered' : 'unregistered';
}

export function __resetPushRegistrationForTests(): void {
  done = null;
  running = null;
  currentUser = null;
  lastFailureAt = -Infinity;
}
