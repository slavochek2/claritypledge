/**
 * @file supabase-probe.ts
 * @description The one question "can Supabase be reached right now?", asked with a small request that needs no
 * session (P1540). Moved here from offline-status-context.tsx (P1848) so that a read can ask it too, before the
 * app says "offline": silence alone is not an outage.
 */
import {
  isServerTroubleStatus,
  networkMark,
  networkSucceededSince,
  recordNetworkSuccess,
  recordNetworkTrouble,
} from './network-outcome';

const PROBE_TIMEOUT_MS = 8_000;
/** P1420: after a failed probe, callers within this window reuse its answer instead of asking again. */
export const PROBE_FAILURE_COOLDOWN_MS = 2_000;

let probeInFlight: Promise<boolean> | null = null;
let lastProbeFailedAt = 0;
/** Outcome-sequence mark taken when the last failed probe settled: a later success voids the cooldown. */
let lastProbeFailedMark = 0;
/** How the last failed probe failed: refused at once, or no answer in time (P1848, measurement only). */
let lastProbeFailure: 'failed' | 'silent' | null = null;

/**
 * One request that answers "can Supabase be reached?"; any HTTP response means yes. Exported for
 * P1420: a write blocked only by an earlier failure probes first instead of refusing outright. Bounded: on a
 * network that hangs instead of failing, no answer in time is a "no" (and the next probe asks again).
 */
export function probeSupabase(timeoutMs = PROBE_TIMEOUT_MS): Promise<boolean> {
  // One shared probe: several writes (or the 20s timer) asking at once send ONE request.
  if (probeInFlight) return probeInFlight;
  // A success sent after that failed probe means its answer is stale: ask again.
  if (
    lastProbeFailedAt &&
    Date.now() - lastProbeFailedAt < PROBE_FAILURE_COOLDOWN_MS &&
    !networkSucceededSince(lastProbeFailedMark)
  ) {
    return Promise.resolve(false);
  }
  const probe = runProbe(timeoutMs).then((ok) => {
    lastProbeFailedAt = ok ? 0 : Date.now();
    lastProbeFailedMark = ok ? 0 : networkMark();
    return ok;
  });
  probeInFlight = probe.finally(() => {
    probeInFlight = null;
  });
  return probeInFlight;
}

/** How the last probe failed, or null when none ran or anything was answered since. */
export function lastProbeFailureKind(): 'failed' | 'silent' | null {
  return networkSucceededSince(lastProbeFailedMark) ? null : lastProbeFailure;
}

/** Test-only. */
export function _resetProbeForTesting(): void {
  probeInFlight = null;
  lastProbeFailedAt = 0;
  lastProbeFailedMark = 0;
  lastProbeFailure = null;
}

async function runProbe(timeoutMs: number): Promise<boolean> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  if (!url) return false;
  // P1739: the gateway answers an unkeyed request 401, which the browser logs as a red resource error.
  // A missing key still sends the check, unkeyed: a missing key must never read as "unreachable".
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  const startedAt = networkMark();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/auth/v1/health`, {
      cache: 'no-store',
      signal: controller.signal,
      ...(anonKey ? { headers: { apikey: anonKey } } : {}),
    });
    lastProbeFailure = null;
    // A troubled answer (5xx, 429) proves the connection, not the recovery: as a success it would be a "reconnect" that
    // re-reads a page whose data still fails, again and again.
    if (!isServerTroubleStatus(res.status)) recordNetworkSuccess(startedAt);
    return true;
  } catch {
    lastProbeFailure = controller.signal.aborted ? 'silent' : 'failed';
    // P1848: trouble, not a request failure. The probe is nobody's read: counted as a failed request it marked
    // every read in progress as failed, and a read that then answered was thrown away.
    recordNetworkTrouble();
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * P1848: is the app online, as far as anything has shown since `mark`? Yes when a request was answered
 * since then, no when the browser reports no network; otherwise the probe decides, within `timeoutMs`.
 */
export async function confirmOnline(mark: number, timeoutMs: number): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (networkSucceededSince(mark)) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A probe already in flight may have been given longer than this caller can wait.
  const ok = await Promise.race([
    probeSupabase(timeoutMs),
    new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs + 50);
    }),
  ]);
  clearTimeout(timer);
  return ok || networkSucceededSince(mark);
}
