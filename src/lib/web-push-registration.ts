/**
 * @file web-push-registration.ts
 * @description P1812: a signed-in person's browser registers its push subscription, so a message or a call can
 * reach it with every tab closed (public/push-sw.js shows it). Silent: never asks for permission, only registers
 * when it was already given. The one place that asks is `turnOnAlerts`, which a press calls.
 *
 * A server call is made only when the account, the endpoint or the server key changed, or after a day. What was
 * last sent is kept in localStorage. One attempt at a time, never from a hidden page. After a failure the wait is
 * five minutes, doubling up to six hours, with a random extra (the same shape as push-registration.ts).
 * A sign-out ends the browser's subscription and closes this site's chat and call notifications.
 */
import { supabase } from '@/lib/supabase';
import { getStoreAppInfo } from '@/lib/store-app';
import { askNotifications, notifyPermission, type NotifyPermission } from '@/lib/calls/call-notify';
import { isIOSDevice } from '@/lib/device/is-ios';
import { signOutUnderWay } from '@/app/data/before-sign-out';
import { REREGISTER_AFTER_MS, RETRY_AFTER_MS, RETRY_MAX_MS } from '@/lib/push-registration';

export type WebPushResult = 'registered' | 'already' | 'skipped' | 'failed';

const STORAGE_KEY = 'cp_web_push_registration';
const WORKER_WAIT_MS = 10_000;

type Sent = { userId: string; endpoint: string; key: string; at: number; session?: string };
type Memory = { sent: Sent | null; failedAt: number; failures: number; waitMs: number };

/** Used when storage is unavailable, so the limits still hold for this page load. */
let fallback: Memory | null = null;

function readMemory(): Memory {
  if (fallback) return fallback;
  try {
    const v = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<Memory> | null;
    const s = v?.sent;
    const sent = s && typeof s.userId === 'string' && typeof s.endpoint === 'string' && typeof s.key === 'string' && typeof s.at === 'number' ? s : null;
    const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
    return { sent, failedAt: num(v?.failedAt, -Infinity), failures: num(v?.failures, 0), waitMs: num(v?.waitMs, 0) };
  } catch {
    return { sent: null, failedAt: -Infinity, failures: 0, waitMs: 0 };
  }
}

function writeMemory(m: Memory): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(m));
    fallback = null;
  } catch {
    fallback = m;
  }
}

let running: Promise<WebPushResult> | null = null;
/** Who is signed in right now. Work started for someone else sends nothing and records nothing. */
let currentUser: string | null = null;
/** The sign-in this page uses. The server ties an address to one, so a new sign-in registers again at once. */
let currentSession = '';

/** The sign-in's id, from its access token (which itself changes every hour); '' when it cannot be read. */
export function sessionIdOf(accessToken: string | null | undefined): string {
  try {
    const part = (accessToken ?? '').split('.')[1] ?? '';
    const id = (JSON.parse(new TextDecoder().decode(keyBytes(part))) as { session_id?: unknown }).session_id;
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}

export function notePushSession(sessionId: string): void {
  currentSession = sessionId;
}

/** A same-site path (one leading slash), or null. Used for the worker's cp-open messages. */
export function sitePathOrNull(raw: unknown): string | null {
  return typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') ? raw : null;
}

function vapidKey(): string {
  const v = import.meta.env.VITE_VAPID_PUBLIC_KEY;
  return typeof v === 'string' ? v.trim() : '';
}

function keyBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64url.length / 4) * 4, '=');
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameBytes(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return true; // not reported: nothing to compare
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

function platform(): 'android' | 'ios' | 'desktop' {
  if (isIOSDevice()) return 'ios';
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent) ? 'android' : 'desktop';
}

function supported(): boolean {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof PushManager !== 'undefined' && typeof Notification !== 'undefined';
}

async function workerRegistration(): Promise<ServiceWorkerRegistration | null> {
  try {
    return (await navigator.serviceWorker.getRegistration()) ?? null;
  } catch {
    return null;
  }
}

function pageHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

function inFailureWait(m: Memory, now: number): boolean {
  return m.failedAt <= now && now - m.failedAt < m.waitMs;
}

function waitAfter(base: number): number {
  if (base * 1.2 >= RETRY_MAX_MS) return RETRY_MAX_MS - Math.floor(Math.random() * RETRY_MAX_MS / 5);
  return base + Math.floor(Math.random() * base / 5);
}

function recordFailure(now: number): 'failed' {
  const m = readMemory();
  const failures = m.failures + 1;
  const base = Math.min(RETRY_AFTER_MS * 2 ** (failures - 1), RETRY_MAX_MS);
  writeMemory({ ...m, failedAt: now, failures, waitMs: waitAfter(base) });
  return 'failed';
}

/** Silent. Call on every sign-in change and whenever the page comes back to the screen. */
export function registerThisBrowser(userId: string | null, now: number = Date.now()): Promise<WebPushResult> {
  currentUser = userId;
  if (!userId) {
    void leaveThisBrowser(false);
    return Promise.resolve('skipped');
  }
  return schedule(now);
}

/** One attempt at a time; a request that arrives meanwhile runs after it, for whoever is signed in then. */
function schedule(now: number): Promise<WebPushResult> {
  if (running) return running.then(() => (currentUser ? schedule(Date.now()) : 'skipped'));
  const userId = currentUser as string;
  running = attempt(userId, now).finally(() => { running = null; });
  return running;
}

/** The worker's registration with push, once the worker is active; null when there is none (local development). */
async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
  const reg = await workerRegistration();
  if (!reg) return null;
  if (!reg.active) {
    // A first visit: the press can come before the worker is ready.
    const ready = navigator.serviceWorker.ready as Promise<unknown> | undefined;
    if (!ready) return null;
    await Promise.race([ready, new Promise((done) => setTimeout(done, WORKER_WAIT_MS))]);
  }
  return reg.active && reg.pushManager ? reg : null;
}

/** This browser's subscription for our server key, made now if needed. Permission was already given. */
async function subscription(reg: ServiceWorkerRegistration, key: string): Promise<PushSubscription> {
  const wanted = keyBytes(key);
  const sub = await reg.pushManager.getSubscription();
  if (sub && sameBytes(sub.options?.applicationServerKey, wanted)) return sub;
  // Made with another server key: it can never receive from this server.
  if (sub) await sub.unsubscribe();
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
}

function alreadySent(userId: string, endpoint: string, key: string, now: number): boolean {
  const sent = readMemory().sent;
  if (!sent || sent.userId !== userId || sent.endpoint !== endpoint || sent.key !== key) return false;
  return (sent.session ?? '') === currentSession && now >= sent.at && now - sent.at < REREGISTER_AFTER_MS;
}

/** Another account used this browser and did not sign out first: nothing of theirs may reach this one. */
async function leaveForAnother(userId: string): Promise<void> {
  const sent = readMemory().sent;
  if (!sent || sent.userId === userId) return;
  await leaveThisBrowser(false);
  // The wait was the other person's. If their subscription would not end, registering takes its address over on the server.
  writeMemory({ sent: readMemory().sent, failedAt: -Infinity, failures: 0, waitMs: 0 });
}

async function attempt(userId: string, now: number): Promise<WebPushResult> {
  const started = Date.now();
  const failedNow = () => now + (Date.now() - started);
  await leaveForAnother(userId); // before every reason to skip
  const key = vapidKey();
  if (getStoreAppInfo() || !supported() || notifyPermission() !== 'granted' || !key || pageHidden() || signOutUnderWay()) return 'skipped';
  const reg = await activeRegistration();
  if (!reg || inFailureWait(readMemory(), now) || currentUser !== userId) return 'skipped';
  let sub: PushSubscription;
  try {
    sub = await subscription(reg, key);
  } catch {
    return recordFailure(failedNow());
  }
  if (currentUser !== userId) {
    // Signed out or switched meanwhile: leave no subscription behind for the next person.
    await leaveThisBrowser(false);
    return 'skipped';
  }
  return send(userId, sub, key, now, failedNow);
}

async function send(userId: string, sub: PushSubscription, key: string, now: number, failedNow: () => number): Promise<WebPushResult> {
  const keys = sub.toJSON().keys;
  if (!sub.endpoint || !keys?.p256dh || !keys.auth) return recordFailure(failedNow());
  if (alreadySent(userId, sub.endpoint, key, now)) return 'already';
  if (pageHidden()) return 'skipped'; // a hidden tab makes no request; it runs again when shown
  const session = currentSession;
  const { error } = await supabase.rpc('register_web_push', { p_endpoint: sub.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth, p_platform: platform() });
  if (currentUser !== userId) {
    // The server may now hold this address for the previous account: end the subscription so it cannot receive.
    await leaveThisBrowser(false);
    return error ? 'skipped' : 'registered';
  }
  if (error) return recordFailure(failedNow());
  writeMemory({ sent: { userId, endpoint: sub.endpoint, key, at: now, session }, failedAt: -Infinity, failures: 0, waitMs: 0 });
  return 'registered';
}

/** The chat was read here: its notification has nothing left to say. Never throws. */
export async function closeChatNotices(conversationId: string): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const shown = await (await workerRegistration())?.getNotifications({ tag: `chat-${conversationId}` });
    shown?.forEach((n) => n.close());
  } catch { /* nothing to close */ }
}

/**
 * Ends this browser's subscription, closes this site's chat and call notifications and forgets what was sent.
 * With `withServer`, also asks the server to drop the endpoint (only possible while the session still exists).
 * Never throws.
 */
async function leaveThisBrowser(withServer: boolean): Promise<void> {
  try {
    if (!supported()) return writeMemory({ ...readMemory(), sent: null });
    const reg = await workerRegistration();
    if (!reg) return writeMemory({ ...readMemory(), sent: null });
    let drop: Promise<unknown> = Promise.resolve();
    try {
      const sub = await reg.pushManager?.getSubscription();
      if (sub && withServer) drop = Promise.resolve(supabase.rpc('unregister_push_token', { p_token: sub.endpoint })).catch(() => undefined);
      // Remembered until the browser has really let go, so a failed attempt is made again at the next chance.
      if (!sub || (await sub.unsubscribe().catch(() => false))) writeMemory({ ...readMemory(), sent: null });
    } catch { /* nothing to end */ }
    // After the subscription has ended: the worker shows nothing without one (push-sw.js), so no notice follows these.
    try {
      const shown = await reg.getNotifications();
      shown.filter((n) => n.tag.startsWith('chat-') || n.tag.startsWith('call-')).forEach((n) => n.close());
    } catch { /* nothing to close */ }
    await drop;
  } catch { /* a sign-out never waits on, or fails by, this */ }
}

/** Registered with onBeforeSignOut: starts before the network sign-out, while the session still exists. */
export function leaveBeforeSignOut(): Promise<void> {
  currentUser = null; // work in flight for this person stops recording
  return leaveThisBrowser(true);
}

/** For a press only: asks permission first (it must run inside the press), then registers without waiting for it. */
export async function turnOnAlerts(userId: string | null): Promise<NotifyPermission> {
  const answer = await askNotifications();
  if (answer === 'granted' && userId) void registerThisBrowser(userId);
  return answer;
}

export function __resetWebPushForTests(): void {
  running = null;
  currentUser = null;
  currentSession = '';
  fallback = null;
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
