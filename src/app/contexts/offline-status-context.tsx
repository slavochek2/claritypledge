/**
 * @file offline-status-context.tsx
 * @description P1369: the one place the offline strip and the session bars learn "offline".
 *
 * Two inputs, deliberately separate:
 *
 *   1. PAGE REPORTS. A page that rendered from the offline read cache reports `cached` with the
 *      `storedAt` of that data; a page that could not load reports `needs-connection`. The strip
 *      shows the OLDEST cached age across the reports and never infers staleness itself — the
 *      invariant is "cached data is never shown as current", and only the page knows what it
 *      rendered from.
 *   2. CONNECTIVITY — `navigator.onLine`, OR the last request to Supabase failed
 *      (network-outcome.ts). Used by the session bars, /ready and /meet, and to show a bare
 *      "Offline" strip. Captive portals report online, so the request outcome counts too.
 *
 * `reconnectTick` bumps when connectivity comes back (the browser's `online` event, or the
 * first successful Supabase response after a failure). Pages that show cached data or the
 * needs-connection body re-read on it, which is what makes the strip disappear "once back
 * online and the page has refreshed". A single failed request does not show offline (P1540): it
 * triggers a probe, and only a failed probe confirms the outage. While unreachable, a light probe checks Supabase every
 * 20 s so that a captive-portal recovery (no `online` event) is noticed too. A hidden tab does neither (P1741): it probes
 * once when shown again if still unreachable, and its `reconnectTick` waits until then.
 */
/* eslint-disable react-refresh/only-export-components -- provider + its hooks and copy live together */
import { t } from '@lingui/core/macro';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  isSupabaseUnreachable,
  networkEverSucceeded,
  subscribeNetworkOutcome,
} from '@/lib/network-outcome';
import { lastProbeFailureKind, probeSupabase } from '@/lib/supabase-probe';
import { formatSeenAge } from '@/lib/format-seen-age';
import { useAuth } from '@/auth';
import { useTabShown } from '@/app/hooks/use-tab-shown';
import { STRIP_OFFLINE_TEXT, STRIP_SLOW_TEXT } from './offline-strip-copy';

export { probeSupabase, PROBE_FAILURE_COOLDOWN_MS, _resetProbeForTesting } from '@/lib/supabase-probe';

/** `slow`: the copy is on screen because the network was slow, not because a request failed
 * (P1337) — the page replaces it when the late answer arrives. */
export type OfflinePageReport = { kind: 'cached'; storedAt: number; slow?: boolean } | { kind: 'needs-connection' };

interface OfflineStatusValue {
  reports: ReadonlyMap<number, OfflinePageReport>;
  setReport: (id: number, report: OfflinePageReport | null) => void;
  offline: boolean;
  reconnectTick: number;
}

const OfflineStatusContext = createContext<OfflineStatusValue | null>(null);

export { STRIP_OFFLINE_TEXT, STRIP_SLOW_TEXT };
/** `age` comes from formatSeenAge, which says "just now" in the reader's language. */
// i18n-ignore: the same message on both sides, in one language
export const stripCachedText = (age: string) => (age === t`just now` ? t`Offline · saved copy` : t`Offline · saved copy from ${age}`);

const PROBE_INTERVAL_MS = 20_000;
/** A reconnect within this long of the previous one means the refresh it caused failed again. */
const RECONNECT_RECOVERY_WINDOW_MS = 30_000;
/** Refresh delay after such a repeat: doubles from the base up to the max; resets once stable. */
const RECONNECT_BACKOFF_BASE_MS = 2_000;
const RECONNECT_BACKOFF_MAX_MS = 60_000;

function useNavigatorOnline(): boolean {
  return useSyncExternalStore(
    (cb) => {
      window.addEventListener('online', cb);
      window.addEventListener('offline', cb);
      return () => {
        window.removeEventListener('online', cb);
        window.removeEventListener('offline', cb);
      };
    },
    () => (typeof navigator !== 'undefined' ? navigator.onLine : true),
    () => true,
  );
}

function useSupabaseUnreachable(): boolean {
  return useSyncExternalStore(subscribeNetworkOutcome, isSupabaseUnreachable, () => false);
}

export function OfflineStatusProvider({ children }: { children: ReactNode }) {
  const [reports, setReports] = useState<ReadonlyMap<number, OfflinePageReport>>(new Map());
  const navigatorOnline = useNavigatorOnline();
  const supabaseUnreachable = useSupabaseUnreachable();
  const shown = useTabShown();
  // P1540: one failed request is a hint, not a verdict (a VPN drops single requests). The strip
  // and session bars go offline only once a health probe ALSO fails; any success clears it.
  const [outageConfirmed, setOutageConfirmed] = useState(false);
  // A probe that fails confirms the outage only if we are STILL unreachable when it answers.
  const confirmIfStillDown = useCallback((ok: boolean) => {
    if (!ok && isSupabaseUnreachable()) setOutageConfirmed(true);
  }, []);
  useEffect(() => {
    if (!supabaseUnreachable) {
      setOutageConfirmed(false);
      return;
    }
    if (!shown) return; // asked when the tab is shown again: this effect runs then
    let cancelled = false;
    void probeSupabase().then((ok) => {
      if (!cancelled) confirmIfStillDown(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [supabaseUnreachable, shown, confirmIfStillDown]);
  const offline = !navigatorOnline || (supabaseUnreachable && outageConfirmed);
  const [reconnectTick, setReconnectTick] = useState(0);

  // Reconnect: offline → online, by either signal. Edge-triggered, and backed off while the
  // connection keeps dropping again right after a reconnect (the re-read it caused failed again):
  // a persistently failing request must not turn every reconnect into an immediate re-read.
  // The edge follows reachability, not the displayed `offline`: an unconfirmed failure (cached
  // page, read deadline) that then succeeds must still re-read, though the strip never showed it.
  const down = !navigatorOnline || supabaseUnreachable;
  const wasOffline = useRef(down);
  const lastTickAt = useRef(0);
  const backoffMs = useRef(0);
  const pendingTick = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heldTick = useRef(false); // P1741: it fell due while the tab was hidden
  const sendTick = useCallback(() => {
    heldTick.current = document.visibilityState === 'hidden';
    if (heldTick.current) return;
    lastTickAt.current = Date.now();
    setReconnectTick((t) => t + 1);
  }, []);
  useEffect(() => {
    if (down) heldTick.current = false;
    if (down && pendingTick.current) {
      // Dropped again before the refresh was due: the next reconnect schedules a new one.
      clearTimeout(pendingTick.current);
      pendingTick.current = null;
    }
    if (wasOffline.current && !down && !pendingTick.current) {
      const now = Date.now();
      backoffMs.current =
        lastTickAt.current && now - lastTickAt.current < RECONNECT_RECOVERY_WINDOW_MS
          ? Math.min(Math.max(backoffMs.current * 2, RECONNECT_BACKOFF_BASE_MS), RECONNECT_BACKOFF_MAX_MS)
          : 0;
      pendingTick.current = setTimeout(() => {
        pendingTick.current = null;
        sendTick();
      }, backoffMs.current);
    }
    wasOffline.current = down;
  }, [down, sendTick]);
  useEffect(() => {
    if (shown && heldTick.current) sendTick();
  }, [shown, sendTick]);
  useEffect(() => () => {
    if (pendingTick.current) clearTimeout(pendingTick.current);
  }, []);

  // The browser says we are back: check Supabase right away rather than waiting for a page.
  useEffect(() => {
    if (!shown) return;
    const onOnline = () => {
      if (isSupabaseUnreachable()) void probeSupabase().then(confirmIfStillDown);
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [shown, confirmIfStillDown]);

  // While unreachable (and the browser thinks it is online), probe now and then. Counted from the show, which probed itself.
  useEffect(() => {
    if (!supabaseUnreachable || !navigatorOnline || !shown) return;
    const id = setInterval(() => {
      // P1540: a failed periodic probe confirms the outage too — the first confirmation probe
      // may have joined one already in flight that answered before the failure that kept us here.
      void probeSupabase().then(confirmIfStillDown);
    }, PROBE_INTERVAL_MS);
    return () => clearInterval(id);
  }, [supabaseUnreachable, navigatorOnline, shown, confirmIfStillDown]);

  const setReport = useCallback((id: number, report: OfflinePageReport | null) => {
    setReports((prev) => {
      const current = prev.get(id);
      if (report === null ? current === undefined : sameReport(current, report)) return prev;
      const next = new Map(prev);
      if (report === null) next.delete(id);
      else next.set(id, report);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({ reports, setReport, offline, reconnectTick }),
    [reports, setReport, offline, reconnectTick],
  );
  return <OfflineStatusContext.Provider value={value}>{children}</OfflineStatusContext.Provider>;
}

function sameReport(a: OfflinePageReport | undefined, b: OfflinePageReport): boolean {
  if (!a || a.kind !== b.kind) return false;
  if (a.kind !== 'cached' || b.kind !== 'cached') return true;
  return a.storedAt === b.storedAt && !!a.slow === !!b.slow;
}

/** Outside the provider (isolated component tests): online, nothing reported. */
const FALLBACK: OfflineStatusValue = {
  reports: new Map(),
  setReport: () => {},
  offline: false,
  reconnectTick: 0,
};

function useOfflineStatus(): OfflineStatusValue {
  return useContext(OfflineStatusContext) ?? FALLBACK;
}

let nextReporterId = 1;

/**
 * A page says what it rendered: `cached` (with its data's `storedAt`), `needs-connection`, or
 * null for live data. Cleared when the page unmounts.
 */
export function useOfflinePageReport(report: OfflinePageReport | null): void {
  const { setReport } = useOfflineStatus();
  const idRef = useRef(0);
  if (idRef.current === 0) idRef.current = nextReporterId++;
  const kind = report?.kind ?? null;
  const storedAt = report?.kind === 'cached' ? report.storedAt : null;
  const slow = report?.kind === 'cached' && !!report.slow;
  useEffect(() => {
    const id = idRef.current;
    setReport(id, kind === null ? null : kind === 'cached' ? { kind, storedAt: storedAt as number, slow } : { kind });
  }, [kind, storedAt, slow, setReport]);
  useEffect(() => {
    const id = idRef.current;
    return () => setReport(id, null);
  }, [setReport]);
}

/** Connectivity for components that cannot work offline (session bars, /ready, /meet). */
export function useConnectivity(): { offline: boolean; reconnectTick: number } {
  const { offline, reconnectTick } = useOfflineStatus();
  return { offline, reconnectTick };
}

/**
 * P1297: connectivity, plus "auth has finished restoring — or we are offline and must not wait".
 * AuthProvider keeps a stored session it could not confirm in "loading" until the network answers
 * either way, so a signed-in person is never sent to /login by a dropped request. Offline that wait
 * can be indefinite, so a page that reads offline (P1369) opens its auth wait on `offline` too, as
 * story-detail does: the offline read cache is keyed by the stored session, not by the context.
 * Only for components inside AuthProvider (which App.tsx nests inside this provider).
 */
export function useConnectivityAndAuthSettled(): { offline: boolean; reconnectTick: number; authSettled: boolean } {
  const { offline, reconnectTick } = useConnectivity();
  const { sessionChecked, isLoading } = useAuth();
  return { offline, reconnectTick, authSettled: (sessionChecked && !isLoading) || offline };
}

/**
 * P1848: may a page that has nothing to show say "You're offline"? Yes when the outage is confirmed, or when
 * nothing has answered in this page load (no proof of a connection). No while the server is known to answer:
 * then the page is only slow, and says that instead.
 */
export function useSayOffline(): boolean {
  const { offline } = useOfflineStatus();
  const unreachable = useSupabaseUnreachable();
  return offline || !networkEverSucceeded() || (unreachable && lastProbeFailureKind() !== null);
}

/** Re-render every minute so "5 min ago" stays true while the strip is up. */
function useMinuteClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** What the strip says, or null when it is hidden. */
export function useOfflineStripText(): string | null {
  const { reports, offline } = useOfflineStatus();
  let oldestCached: number | null = null;
  let needsConnection = false;
  let allSlow = true;
  for (const r of reports.values()) {
    if (r.kind === 'cached') {
      oldestCached = oldestCached === null ? r.storedAt : Math.min(oldestCached, r.storedAt);
      if (!r.slow) allSlow = false;
    } else needsConnection = true;
  }
  const now = useMinuteClock(oldestCached !== null);
  // P1337: slow is not offline. Only when every copy on screen is there for slowness, and no
  // request is failing right now, does the strip say so instead of "Offline".
  if (oldestCached !== null) return allSlow && !offline ? STRIP_SLOW_TEXT : stripCachedText(formatSeenAge(oldestCached, now));
  if (needsConnection || offline) return STRIP_OFFLINE_TEXT;
  return null;
}

/** True while the strip is on screen — for chrome that must make room for it (the fixed nav). */
export function useOfflineStripShown(): boolean {
  return useOfflineStripText() !== null;
}
