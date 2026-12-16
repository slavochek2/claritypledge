/**
 * P1631: starting the model run of a Clarify draft, once per draft per tab, and telling the open thread when a run ended so it
 * reads the drafts again. The run itself is the `clarify-draft` edge function; what it ended in is read back from the database.
 */
import { invokeClarifyDraft, markClarifyFailed, type InvokeResult } from '@/app/data/clarify-service';
import type { ClarifyOffer } from '@/app/data/clarify-story-types';
import { trackOnce, trackPressEnded } from './clarify-analytics';
import { whenVisible } from '@/app/prototypes/events/when-visible';

/** Metered-services rule 3: a hidden tab makes no requests. Resolves now when the tab is visible, else when it is next shown. */
const untilVisible = () => new Promise<void>((go) => { whenVisible(go); });

const started = new Set<string>();
/** The newest run of each draft in this tab: a run parked waiting for the tab, then replaced by a retry, sends nothing once shown (Opus r12 #5). */
const runs = new Map<string, number>();

/** Re-invokes after a pending (202) answer, and the wait before each: 1 to 3 seconds. */
export const REINVOKES = 2;
const reinvokeDelayMs = () => 1_000 + Math.random() * 2_000;
const threads = new Set<string>();

/** A Clarify press holds the generic reply for its copy at most this long, whatever the press does. */
export const CLARIFY_START_HOLD_MAX_MS = 15_000;
let startsInFlight = 0;
let startWaiters: Array<() => void> = [];

/**
 * Runs a Clarify press. The copy it creates reaches this tab by realtime, possibly before the press has its answer, so the mirror
 * provider holds its decision about a Clarify copy while a press is in flight (`clarifyStartsSettled`). `threadKnown` registers
 * the new root the moment the server has named it.
 */
export async function trackClarifyStart<R>(press: (threadKnown: (rootId: string) => void) => Promise<R>): Promise<R> {
  startsInFlight += 1;
  const hold: { on: boolean; timer?: ReturnType<typeof setTimeout> } = { on: true };
  const release = () => {
    if (!hold.on) return;
    hold.on = false;
    clearTimeout(hold.timer);
    startsInFlight = Math.max(0, startsInFlight - 1);
    if (startsInFlight === 0) {
      const now = startWaiters;
      startWaiters = [];
      now.forEach((go) => go());
    }
  };
  hold.timer = setTimeout(release, CLARIFY_START_HOLD_MAX_MS);
  try {
    return await press((rootId) => {
      registerClarifyThread(rootId);
      release();
    });
  } finally {
    release();
  }
}

/** A promise that settles when no Clarify press is in flight; null when none is. */
export function clarifyStartsSettled(): Promise<void> | null {
  return startsInFlight === 0 ? null : new Promise<void>((go) => startWaiters.push(go));
}

/** Remembers that this root is a Clarify draft thread, so the generic mirror reply stays silent in it (as for canvas threads). */
export function registerClarifyThread(rootId: string): void {
  threads.add(rootId);
}
export function isClarifyThread(rootId: string | null | undefined): boolean {
  return !!rootId && threads.has(rootId);
}
const listeners = new Set<(draftId: string) => void>();
const touched = new Set<(rootId: string) => void>();

/** The thread changed under the open screen (a message and its draft were just made): it reads the drafts again. */
export function touchClarifyThread(rootId: string): void {
  touched.forEach((l) => l(rootId));
}
export function onClarifyThreadTouched(listener: (rootId: string) => void): () => void {
  touched.add(listener);
  return () => void touched.delete(listener);
}

/** Called when a run this tab started has ended (whatever it ended in). */
export function onClarifyRunEnded(listener: (draftId: string) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Starts the run unless this tab already did. Never throws: the draft row holds the outcome.
 *  `key` tells runs of one draft apart: a press's story row that later becomes a guess question is a second run of the same draft id (P1632 decision 26). */
export async function runClarifyDraft(draftId: string, key: string = draftId): Promise<InvokeResult | null> {
  if (started.has(key)) return null;
  started.add(key);
  const run = (runs.get(key) ?? 0) + 1;
  runs.set(key, run);
  const replaced = () => runs.get(key) !== run;
  // each call waits for the tab to be visible: a pick tapped just before the tab was hidden, or a re-invoke whose pause ran while it was
  // hidden, is sent when the tab is shown again. One that never returns leaves the draft queued for the server's 5-minute sweep.
  await untilVisible();
  if (replaced()) return null;
  let result = await invokeClarifyDraft(draftId);
  // 202 (the context was locked, or another call has the draft): ask again after a short jittered pause, at most twice, so the draft
  // is not left "thinking" until the server's 5-minute abandon sweep. A call another device is really running just answers pending again.
  for (let again = 0; again < REINVOKES && result.ok && result.pending; again += 1) {
    await new Promise<void>((go) => setTimeout(go, reinvokeDelayMs()));
    await untilVisible();
    if (replaced()) return null;
    result = await invokeClarifyDraft(draftId);
  }
  // A call that could not start the run (network, 5xx, boot error) leaves the draft queued: the server fails it now, so the thread
  // shows Retry on its next read and not "thinking" until the 5-minute sweep. A cap and a still-pending answer are not this case.
  // Only at once and only from a visible tab (metered-services rule 3). A mark held until the tab is shown again could land after the sweep failed the
  // draft and another tab queued a retry of it, and fail that fresh attempt (clarify_mark_failed accepts any never-started queued draft), so a run
  // that fails while hidden leaves the draft to the sweep.
  // A run a retry replaced while its call was out marks nothing either: the draft is the retry's now, queued and not yet started, which the mark would
  // fail (Codex r14 #1). Another tab's retry cannot be seen from here; that window is a known limitation in P1733.
  if (!result.ok && result.reason === 'failed' && document.visibilityState !== 'hidden' && !replaced()) {
    try { await markClarifyFailed(draftId); } catch { /* the sweep is the backstop */ }
  }
  trackPressEnded(draftId, result.ok ? result.found : undefined);
  if (!result.ok) trackOnce(`${draftId}:${run}`, 'clarify_stopped', { kind: 'draft', code: result.reason });
  listeners.forEach((l) => l(draftId));
  // P1632: the story a press chained is normally run by the server in the same call; one it left queued is run once here. 'ticks' and 'ask' wait for the owner
  if (result.ok && result.next?.state === 'queued') void runClarifyDraft(result.next.draftId);
  return result;
}

/** The other half the server offered: run once when it is queued; a tick list or a question waits for the owner. */
export function runOffer(offer: ClarifyOffer | null | undefined): void {
  if (offer?.state === 'queued') void runClarifyDraft(offer.draftId);
}

/** P1632 decision 26: a guess run of a draft, once per tab; its own key, so an earlier story run of the same row does not stop it. */
export const runClarifyGuess = (draftId: string) => runClarifyDraft(draftId, `${draftId}:guess`);

/** The start answer of a guess row (places B, C, D): run it once under the guess key, the key the thread read uses, so the two paths never invoke one row twice. */
export function runGuessOffer(offer: ClarifyOffer | null | undefined): void {
  if (offer?.state === 'queued') void runClarifyGuess(offer.draftId);
}

/** A retry is a new run of the same draft: allow it to start again. */
export function forgetClarifyRun(draftId: string): void {
  started.delete(draftId);
  started.delete(`${draftId}:guess`);
}

/** Tests only. */
export function resetClarifyRuns(): void {
  started.clear();
  runs.clear();
  threads.clear();
  startsInFlight = 0;
  startWaiters = [];
  listeners.clear();
  touched.clear();
}
