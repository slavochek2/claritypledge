/**
 * @file push-registration.ts
 * @description P1738 Solution 3: inside the store app, a signed-in person's phone registers its push token,
 * so a call can reach it later (Part B sends). Only when notifications are allowed (Android issues a token
 * even without permission); with them off, the phone's token is unregistered instead. The server ties the
 * row to this sign-in session, re-points a token another account held, and drops rows whose session ended.
 *
 * Cost (metered-services): at most one token lookup and one call per account per day while the app stays
 * open, plus one after each sign-in. Never from a hidden page. One call at a time.
 */
import { supabase } from '@/lib/supabase';
import { getStoreAppInfo } from '@/lib/store-app';

type AppInfo = { version?: unknown; notificationsEnabled?: unknown; token?: unknown };
type StoreShell = { getInfo?: (opts: { token: boolean }) => Promise<AppInfo> };

export type RegisterResult = 'registered' | 'unregistered' | 'already' | 'skipped' | 'failed';

/** Re-register after this long, so a phone left open keeps its row fresh. */
export const REREGISTER_AFTER_MS = 24 * 60 * 60 * 1000;

let done: { userId: string; at: number; registered: boolean } | null = null;
let running: Promise<RegisterResult> | null = null;

/** Who is signed in right now; a lookup that finishes after a sign-out or account switch sends nothing. */
let currentUser: string | null = null;

export function registerThisPhone(userId: string | null, now: number = Date.now()): Promise<RegisterResult> {
  currentUser = userId;
  if (!userId) {
    done = null; // signed out: the next sign-in, even to the same account, registers again
    return Promise.resolve('skipped');
  }
  if (running) return running.then(() => registerThisPhone(userId, Date.now()));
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

async function attempt(userId: string, now: number): Promise<RegisterResult> {
  const app = getStoreAppInfo();
  if (!app || app.shell !== 'capacitor') return 'skipped';
  if (typeof document !== 'undefined' && document.hidden) return 'skipped';
  if (done && done.userId === userId && now - done.at < REREGISTER_AFTER_MS) return 'already';
  const info = await askAppForToken();
  if (currentUser !== userId) return 'skipped';
  if (!info) return 'skipped';
  if (info.notificationsEnabled !== true) {
    // Notifications are off (perhaps turned off in Android settings since the last open): this phone must
    // not ring, so its token is unregistered, once per account per day like a registration.
    const { error } = await supabase.rpc('unregister_push_token', { p_token: info.token });
    if (error) return 'failed';
    done = { userId, at: now, registered: false };
    return 'unregistered';
  }
  const version = typeof info.version === 'string' ? info.version : null;
  const { error } = await supabase.rpc('register_push_token', { p_token: info.token, p_shell: 'capacitor', p_app_version: version });
  if (error) return 'failed';
  done = { userId, at: now, registered: true };
  return 'registered';
}

export function __resetPushRegistrationForTests(): void {
  done = null;
  running = null;
  currentUser = null;
}
