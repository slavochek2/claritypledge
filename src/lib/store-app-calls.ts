/**
 * @file store-app-calls.ts
 * @description P1738 Part B: the page's side of the store app's ringing. Each call goes to the app's StoreShell plugin,
 * which only answers the trusted page; outside the app, or with an older app build, every call is a no-op.
 * - setAccount: who is signed in here (a ring for anyone else shows nothing) and the anon key the lock-screen Decline uses.
 * - tellAppLanguage: the language this page shows, for the words the app itself draws.
 * - receive-calls settings: read, turn on or off (on asks for notification permission), open Android's own setting;
 *   and whether this account was already asked on this phone.
 * - callState: the call connected or ended (starts or stops the app's ongoing-call service).
 * - onCallHold: a phone call put the Clarity call on hold, or ended and resumed it.
 * - takeAnswerMarker: the `#answer=<call>` the app opens after Accept on its call screen.
 */
import { getStoreAppInfo } from '@/lib/store-app';

export type CallSettings = { receiveCalls: boolean; notificationsEnabled: boolean; fullScreenAllowed: boolean; canRing: boolean };
type Listener = { remove: () => Promise<void> | void };
type AppEvent = { held?: boolean; floating?: boolean; conversationId?: string };
type Shell = {
  setAccount?: (o: { userId: string | null; anonKey?: string }) => Promise<CallSettings>;
  setReceiveCalls?: (o: { on: boolean }) => Promise<CallSettings>;
  openCallSetting?: (o: { which: 'notifications' | 'fullScreen' }) => Promise<void>;
  confirmAnswer?: (o: { callId: string }) => Promise<{ ok?: unknown }>;
  callState?: (o: { state: 'connected' | 'ended' | 'ringDone'; conversationId?: string }) => Promise<void>;
  getInfo?: (o: { token: boolean }) => Promise<Partial<CallSettings>>;
  /** P1910 (store-app-call-view.ts). */
  setCallFloat?: (o: { on: boolean; wide: boolean }) => Promise<{ canFloat?: unknown }>;
  setStatusBar?: (o: { hidden: boolean }) => Promise<void>;
  /** P1965 (store-app-still-there.ts). */
  setStillThere?: (o: { on: boolean; secondsLeft?: number; quiet?: boolean }) => Promise<{ shown?: unknown; sound?: unknown }>;
  /** P1942 (store-app-call-sound.ts). */
  getCallSound?: () => Promise<unknown>;
  setCallSound?: (o: { output: string; split: boolean; mic?: string }) => Promise<unknown>;
  /** P1930 (store-app-messages.ts). */
  clearChat?: (o: { conversationId: string }) => Promise<void>;
  setChatInView?: (o: { conversationId: string | null }) => Promise<void>;
  /** P1945: the language of the app's own words (a ring on the lock screen, a notice). */
  setLanguage?: (o: { tag: string }) => Promise<void>;
  addListener?: (event: string, fn: (data: AppEvent) => void) => Promise<Listener> | Listener;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function shell(): Shell | null {
  if (getStoreAppInfo()?.shell !== 'capacitor') return null;
  return (window as unknown as { Capacitor?: { Plugins?: { StoreShell?: Shell } } }).Capacitor?.Plugins?.StoreShell ?? null;
}

function settingsOf(v: unknown): CallSettings | null {
  const o = v as Partial<CallSettings> | null;
  if (!o || typeof o.receiveCalls !== 'boolean' || typeof o.canRing !== 'boolean') return null;
  return { receiveCalls: o.receiveCalls, notificationsEnabled: o.notificationsEnabled === true, fullScreenAllowed: o.fullScreenAllowed === true, canRing: o.canRing };
}

export async function quietly<T>(fn: () => Promise<T> | undefined): Promise<T | null> {
  try {
    return (await fn()) ?? null;
  } catch {
    return null;
  }
}

/** True inside the app build that can ring (it has the call methods). */
export function storeAppCanRingCalls(): boolean {
  return typeof shell()?.setReceiveCalls === 'function';
}

export async function setAppAccount(userId: string | null, anonKey: string | undefined): Promise<void> {
  const s = shell();
  if (!s?.setAccount) return;
  await quietly(() => s.setAccount?.({ userId, ...(anonKey ? { anonKey } : {}) }));
}

/** P1945 A10: the app's own words follow the language this page shows. */
export async function tellAppLanguage(tag: string): Promise<void> {
  await quietly(() => shell()?.setLanguage?.({ tag }));
}

export async function readCallSettings(): Promise<CallSettings | null> {
  const s = shell();
  if (!s?.setReceiveCalls) return null;
  return settingsOf(await quietly(() => s.getInfo?.({ token: false })));
}

export async function setReceiveCalls(on: boolean): Promise<CallSettings | null> {
  const s = shell();
  return settingsOf(await quietly(() => s?.setReceiveCalls?.({ on })));
}

// P1849: whether this account was already asked on this phone to receive calls. One entry per account.
const askedKey = (userId: string) => `cp_calls_asked:${userId}`;
export function wasCallsAsked(userId: string): boolean {
  try { return localStorage.getItem(askedKey(userId)) !== null; } catch { return false; }
}
/** False when it could not be stored. */
export function noteCallsAsked(userId: string): boolean {
  try { localStorage.setItem(askedKey(userId), '1'); return true; } catch { return false; }
}
export function forgetCallsAsked(userId: string): void {
  try { localStorage.removeItem(askedKey(userId)); } catch { /* storage unavailable: nothing was stored */ }
}

export async function openCallSetting(which: 'notifications' | 'fullScreen'): Promise<void> {
  await quietly(() => shell()?.openCallSetting?.({ which }));
}

export async function reportCallState(state: 'connected' | 'ended' | 'ringDone', conversationId?: string | null): Promise<void> {
  const s = shell();
  if (!s?.callState) return;
  if (state === 'connected' && (!conversationId || !UUID.test(conversationId))) return;
  // "ended" names its chat when known, so the app ignores a late end of a previous call (review round 3).
  const conv = conversationId && UUID.test(conversationId) ? conversationId : null;
  await quietly(() => s.callState?.(conv && state !== 'ringDone' ? { state, conversationId: conv } : { state }));
}

/** Subscribes to hold and resume; returns the unsubscribe. */
export function onCallHold(fn: (held: boolean) => void): () => void {
  return listen('callHold', (d) => fn(d?.held === true));
}

/** Android ended the call from outside the page (a headset button, the system's call screen): the page leaves too. */
export function onCallEndedBySystem(fn: () => void): () => void {
  return listen('callEndedBySystem', () => fn());
}

export function listen(event: string, fn: (data: AppEvent) => void): () => void {
  const s = shell();
  if (!s?.addListener) return () => {};
  let handle: Listener | null = null;
  let gone = false;
  void Promise.resolve(s.addListener(event, fn)).then((h) => {
    if (gone) void h.remove();
    else handle = h;
  }).catch(() => {});
  return () => {
    gone = true;
    if (handle) void handle.remove();
  };
}

/**
 * Whether the app really handed this Accept to the page. A marker that arrived any other way (a link in a chat, a
 * typed address) is refused, so it can never answer a ringing call by itself (security review).
 */
export async function confirmAnswerWithApp(callId: string): Promise<boolean> {
  const s = shell();
  if (!s?.confirmAnswer || !UUID.test(callId)) return false;
  try {
    return (await s.confirmAnswer({ callId }))?.ok === true;
  } catch {
    return false;
  }
}

/**
 * The call just accepted on the phone's own call screen, from the marker until the page's own Accept hands it to the call
 * screen. The page never rings it a second time, and once the app confirms it (`confirmed`) the page shows it connecting
 * instead of ringing in (P1921). It lapses HANDOVER_MS after the marker unless the page's Accept has started (`hold`), so
 * a hand-over the page never completes leaves the call ringing as before. `conversationId` is the chat the app opened,
 * known before the page's call list has loaded.
 */
export interface Handover { id: string; conversationId: string | null; confirmed: boolean }
const HANDOVER_MS = 20_000;
let handover: Handover | null = null;
let handoverTimer: ReturnType<typeof setTimeout> | null = null;
const handoverListeners = new Set<() => void>();
const lapseListeners = new Set<(h: Handover) => void>();
function stopHandoverTimer(): void {
  if (handoverTimer) clearTimeout(handoverTimer);
  handoverTimer = null;
}
function notifyHandover(): void {
  // Notified on a microtask: the marker is read during a render, and listeners re-render other components.
  queueMicrotask(() => handoverListeners.forEach((l) => l()));
}
function startHandover(h: Handover): void {
  stopHandoverTimer();
  handover = h;
  handoverTimer = setTimeout(() => {
    handoverTimer = null;
    const lapsed = handover;
    handover = null;
    notifyHandover();
    // Only a confirmed hand-over was shown as connecting: the page says what became of it.
    if (lapsed?.confirmed) lapseListeners.forEach((l) => l(lapsed));
  }, HANDOVER_MS);
  notifyHandover();
}
/** The call the phone handed over by Accept and the page is still answering, or null (confirmed or not). */
export function handedOverCall(): string | null {
  return handover?.id ?? null;
}
/** The whole hand-over, a new object on every change (for useSyncExternalStore). */
export function currentHandover(): Handover | null {
  return handover;
}
export function subscribeHandover(l: () => void): () => void {
  handoverListeners.add(l);
  return () => handoverListeners.delete(l);
}
/** A confirmed hand-over that lapsed before the page's Accept started. */
export function onHandoverLapse(l: (h: Handover) => void): () => void {
  lapseListeners.add(l);
  return () => lapseListeners.delete(l);
}
/** The app confirmed it handed this Accept over: from now on it shows as connecting. */
export function confirmHandover(callId: string): void {
  if (handover?.id !== callId || handover.confirmed) return;
  handover = { ...handover, confirmed: true };
  notifyHandover();
}
/** The page's own Accept has started: its own deadlines end it from now on, never the lapse. */
export function holdHandover(callId: string): void {
  if (handover?.id === callId) stopHandoverTimer();
}
/** The page finished with the hand-over (joined, refused, given up, gone): the call is ordinary again. */
export function endHandover(callId: string): void {
  if (handover?.id !== callId) return;
  stopHandoverTimer();
  handover = null;
  notifyHandover();
}
export function __resetHandoverForTests(): void {
  stopHandoverTimer();
  handover = null;
  notifyHandover();
}

/** The chat the app opened with the marker: `/chats/c/<chat>`. */
function chatOfPath(): string | null {
  const id = /^\/chats\/c\/([0-9a-f-]{36})\/?$/.exec(window.location.pathname)?.[1];
  return id && UUID.test(id) ? id : null;
}

/** Reads and removes `#answer=<call id>` from the address, so a reload does not answer again. Only inside the app
 *  that can ring: in a browser, a link carrying the marker answers nothing (review round 1, Opus). */
export function takeAnswerMarker(): string | null {
  if (typeof window === 'undefined' || !storeAppCanRingCalls()) return null;
  const m = /^#answer=([0-9a-f-]{36})$/.exec(window.location.hash);
  const id = m?.[1];
  if (!id || !UUID.test(id)) return null;
  history.replaceState(history.state, '', window.location.pathname + window.location.search);
  startHandover({ id, conversationId: chatOfPath(), confirmed: false });
  return id;
}
