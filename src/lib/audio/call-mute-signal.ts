/**
 * @file call-mute-signal.ts
 * @description P1802: Mute in a call also stops this person's voice reaching the transcript. A call says "muted" here at
 * the PRESS (before the engine confirms it), and every room capture in this browser reads it: the one in this tab, and the
 * one in another tab that holds the capture lock (P1307 records in one tab per browser, which need not be the call's tab).
 *
 * In this tab the signal is a set of muted calls (a page may run more than one call hook). Across tabs it is one
 * localStorage entry per tab, `tab id -> expiry`, rewritten while muted. A tab that is closed or put in the back-forward
 * cache withdraws its entry on `pagehide` (and a page restored from that cache publishes it again); one that crashes
 * leaves an entry that lapses after ENTRY_TTL_MS. A lapse can only RESUME a capture late, never let one
 * record while someone is muted: the entry is refreshed well inside the TTL, also from a hidden tab, whose timers the
 * browser may slow to one a minute.
 *
 * Pausing never touches the microphone (P1688: one opening per tab): the capture holds its stream and records nothing.
 */

/** The localStorage key of the cross-tab entries. */
export const CALL_MUTE_STORAGE_KEY = 'cp_call_muted';
/** An entry not refreshed for this long is a tab that died muted: it no longer holds anyone's capture paused. */
export const ENTRY_TTL_MS = 5 * 60_000;
/** How often a muted tab rewrites its entry. A hidden tab's timers may run once a minute; this stays far inside the TTL. */
export const REFRESH_MS = 30_000;

const tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
/** The calls in this tab that are muted now. */
const mutedHere = new Set<symbol>();
const listeners = new Set<() => void>();
let refreshTimer: ReturnType<typeof setInterval> | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
let windowWired = false;
/** Between `pagehide` and a `pageshow` from the back-forward cache: the tab says nothing to other tabs. */
let pageHidden = false;
/** This tab's entry is in the shared key (as last written by this tab). */
let published = false;

type Entries = Record<string, number>;

function readEntries(): Entries {
  try {
    const raw = localStorage.getItem(CALL_MUTE_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Entries = {};
    for (const [k, v] of Object.entries(parsed)) if (typeof v === 'number') out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/**
 * Rewrites this tab's entry (present while muted), dropping lapsed entries of other tabs on the way. A tab with no entry
 * to publish or withdraw leaves the shared key alone: every write is a read-modify-write that can drop another tab's
 * fresh entry, so only a tab that must change its own takes that chance (review rounds 3 and 4).
 */
function writeMine(): void {
  const want = mutedHere.size > 0 && !pageHidden;
  if (!want && !published) return;
  try {
    const now = Date.now();
    const entries: Entries = Object.fromEntries(
      Object.entries(readEntries()).filter(([k, until]) => k !== tabId && until > now),
    );
    if (want) entries[tabId] = now + ENTRY_TTL_MS;
    if (Object.keys(entries).length > 0) localStorage.setItem(CALL_MUTE_STORAGE_KEY, JSON.stringify(entries));
    else localStorage.removeItem(CALL_MUTE_STORAGE_KEY);
    published = want;
  } catch { /* private browsing: other tabs are not told; this tab still is */ }
}

/** The earliest expiry among other tabs' live entries, or null. */
function nextOtherExpiry(): number | null {
  const now = Date.now();
  let next: number | null = null;
  for (const [k, until] of Object.entries(readEntries())) {
    if (k !== tabId && until > now && (next === null || until < next)) next = until;
  }
  return next;
}

function notify(): void {
  listeners.forEach((l) => l());
  // An entry that lapses changes the answer with no storage event: tell the listeners then too.
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = null;
  const next = listeners.size > 0 ? nextOtherExpiry() : null;
  if (next !== null) expiryTimer = setTimeout(notify, Math.max(0, next - Date.now()) + 50);
}

function onStorage(e: StorageEvent): void {
  if (e.key === CALL_MUTE_STORAGE_KEY || e.key === null) notify();
}

/** The refresh runs exactly while this tab publishes an entry. */
function syncRefresh(): void {
  const publishing = mutedHere.size > 0 && !pageHidden;
  if (publishing && !refreshTimer) refreshTimer = setInterval(writeMine, REFRESH_MS);
  if (!publishing && refreshTimer) {
    clearInterval(refreshTimer);
    refreshTimer = null;
  }
}

/**
 * Leaving the page withdraws this tab's entry so nobody elsewhere stays paused for a tab that is gone. The calls in this
 * tab keep their state: a page restored from the back-forward cache is still muted, and publishes it again.
 */
function onPageHide(): void {
  pageHidden = true;
  syncRefresh();
  writeMine();
}

/** Any page shown again after a pagehide in this same page (the back-forward cache) publishes its calls' mute again. */
function onPageShow(): void {
  if (!pageHidden) return;
  pageHidden = false;
  syncRefresh();
  writeMine();
  notify();
}

function wireWindow(): void {
  if (windowWired || typeof window === 'undefined') return;
  windowWired = true;
  window.addEventListener('storage', onStorage);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
}

/**
 * A call in this tab says whether its person is muted now. Called at the press, at a join that starts muted, and with
 * `false` once the call has let go (its own end, after a transcript that stops with the call has stopped).
 */
export function setCallMuted(call: symbol, muted: boolean): void {
  const was = mutedHere.size > 0;
  if (muted) mutedHere.add(call);
  else mutedHere.delete(call);
  const now = mutedHere.size > 0;
  if (now === was) return;
  wireWindow();
  writeMine();
  syncRefresh();
  notify();
}

/** Someone's call in this browser is muted now: this tab's, or a live entry of another tab. */
export function callMuted(): boolean {
  if (mutedHere.size > 0) return true;
  return nextOtherExpiry() !== null;
}

/** A call in THIS tab is muted now. A final piece cut at a mute here was recorded before the press; one cut while only
 *  another tab is muted may hold audio from after it (that tab's press reaches this one late). */
export function callMutedHere(): boolean {
  return mutedHere.size > 0;
}

/** Called whenever the answer of callMuted() may have changed (here, in another tab, or as an entry lapses). */
export function subscribeCallMuted(listener: () => void): () => void {
  wireWindow();
  listeners.add(listener);
  if (listeners.size === 1) notify();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && expiryTimer) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
  };
}

/** Test seam: forget every call and timer. Never called by product code. */
export function resetCallMuteSignalForTests(): void {
  mutedHere.clear();
  listeners.clear();
  pageHidden = false;
  published = false;
  if (refreshTimer) clearInterval(refreshTimer);
  if (expiryTimer) clearTimeout(expiryTimer);
  refreshTimer = null;
  expiryTimer = null;
  try {
    localStorage.removeItem(CALL_MUTE_STORAGE_KEY);
  } catch { /* ignore */ }
}

/** Test seam: this tab's id in the cross-tab entries. */
export function callMuteTabIdForTests(): string {
  return tabId;
}
