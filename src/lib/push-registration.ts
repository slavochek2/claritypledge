/**
 * @file push-registration.ts
 * @description P1738 Solution 3: inside the store app, a signed-in person's phone registers its push token,
 * so a call can reach it later (Part B sends). Only when notifications are allowed (Android issues a token
 * even without permission); with them off, the phone's token is unregistered instead. The server ties the
 * row to this sign-in session, re-points a token another account held, and drops rows whose session ended.
 *
 * Every open asks the app (on the phone, no server call) for its token and whether notifications are on.
 * A server call is made only when the account, the token or that answer changed, or once a day. What was
 * last sent is kept in localStorage, so a reload does not send again. Never from a hidden page, one call at
 * a time, and after a failure no new call for five minutes, also across reloads.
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

const STORAGE_KEY = 'cp_push_registration';

/** The last server call that worked (who, which token, registered or not, when) and the last failure. */
type Sent = { userId: string; token: string; registered: boolean; at: number };
type Memory = { sent: Sent | null; failedAt: number };

function readMemory(): Memory {
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Memory> | null;
    const s = v?.sent;
    const sent = s && typeof s.userId === 'string' && typeof s.token === 'string' && typeof s.registered === 'boolean' && typeof s.at === 'number' ? s : null;
    return { sent, failedAt: typeof v?.failedAt === 'number' ? v.failedAt : -Infinity };
  } catch {
    return { sent: null, failedAt: -Infinity };
  }
}

function writeMemory(m: Memory): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(m));
  } catch { /* storage unavailable: this page load still limits itself */ }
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

function sameAsSent(sent: Sent | null, userId: string, token: string, registered: boolean, now: number): boolean {
  return !!sent && sent.userId === userId && sent.token === token && sent.registered === registered && now - sent.at < REREGISTER_AFTER_MS;
}

async function attempt(userId: string, now: number): Promise<RegisterResult> {
  const app = getStoreAppInfo();
  if (!app || app.shell !== 'capacitor' || pageHidden()) return 'skipped';
  const info = await askAppForToken();
  // The person may have signed out, switched account or left the app while the app answered.
  if (!info || currentUser !== userId || pageHidden()) return 'skipped';
  const wantRegistered = info.notificationsEnabled === true;
  const memory = readMemory();
  if (sameAsSent(memory.sent, userId, info.token, wantRegistered, now)) return 'already';
  if (now - memory.failedAt < RETRY_AFTER_MS) return 'skipped';
  // With notifications off, the token to remove is the one last registered (Firebase may have rotated it).
  const removeToken = memory.sent?.registered ? memory.sent.token : info.token;
  const { error } = wantRegistered
    ? await supabase.rpc('register_push_token', { p_token: info.token, p_shell: 'capacitor', p_app_version: typeof info.version === 'string' ? info.version : null })
    : await supabase.rpc('unregister_push_token', { p_token: removeToken });
  if (currentUser !== userId) return error ? 'failed' : wantRegistered ? 'registered' : 'unregistered';
  if (error) {
    writeMemory({ ...readMemory(), failedAt: now });
    return 'failed';
  }
  writeMemory({ sent: { userId, token: info.token, registered: wantRegistered, at: now }, failedAt: -Infinity });
  return wantRegistered ? 'registered' : 'unregistered';
}

export function __resetPushRegistrationForTests(): void {
  running = null;
  currentUser = null;
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
