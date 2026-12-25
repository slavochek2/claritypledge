/**
 * @file room-capture-tap.ts
 * @description P1596: starting the audio tap is retried a few times before the bar says nothing is being recorded.
 * The wait is short and jittered (it is a one-off setup, not a polling loop: at most 2 extra attempts per start).
 */

import { captureBarPart } from '@/app/components/session/capture-bar-part';
import { acquireMic } from '@/lib/audio/mic-owner';
import { withDeadline } from '@/lib/load-with-deadline';

/**
 * P1587: the recorder loads when a capture starts, bounded so a stalled download fails into the retry below. P1917: the bar
 * loads after opening too, and recording waits for it: with no bar there is no recorder, so nothing is ever recorded
 * without the sign that says so (P1307 D9).
 */
export const loadSliceRecorder = () =>
  withDeadline(Promise.all([import('@/lib/audio/slice-recorder'), captureBarPart.load()]).then(([recorder]) => recorder));

export const TAP_START_ATTEMPTS = 3;
const TAP_BACKOFF_MS = [500, 1_500];

/** Runs `start` until it resolves, at most TAP_START_ATTEMPTS times. Returns whether it ever did. */
export async function startTapWithRetry(
  start: () => Promise<void>,
  stillWanted: () => boolean,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<boolean> {
  for (let attempt = 0; attempt < TAP_START_ATTEMPTS; attempt++) {
    try {
      await start();
      return true;
    } catch (err) {
      console.error(`[room-capture] audio tap could not start (attempt ${attempt + 1}):`, err);
      // Cancelled is not a failure: the bar must not say "Not recording" after a pause or End.
      if (!stillWanted()) return true;
      if (attempt === TAP_START_ATTEMPTS - 1) return false;
      await sleep(TAP_BACKOFF_MS[attempt] * (0.75 + Math.random() * 0.5));
      if (!stillWanted()) return true;   // End or a pause landed while waiting
    }
  }
  return false;
}

/** A resume's retry is wanted while not paused and no stop came: End bumps the generation and clears the pause latch. */
export function stillResuming(gen: { current: number }, paused: { current: boolean }): () => boolean {
  const at = gen.current;
  return () => !paused.current && gen.current === at;
}

/** The recording bar's file did not download, so the microphone was never asked for (P1924). */
export class BarNotLoadedError extends Error {}

/** Why a start failed after the join, for the message the person sees. */
export const failedStartReason = (err: unknown) => (err instanceof BarNotLoadedError ? 'connection' as const : 'microphone' as const);

/**
 * P1917: the microphone opens only once the bar is here. The bar is what says "Not recording" and holds Stop, so without it a
 * failed start would leave the microphone on with nothing on the page. The bar is tried like the tap; if it cannot load, this
 * throws BarNotLoadedError, and the person is told to check the connection (P1924). Null when the capture ended meanwhile.
 */
export async function openMicWithBar(stillWanted: () => boolean): Promise<MediaStream | null> {
  if (!captureBarPart.loaded) {
    const here = await startTapWithRetry(() => withDeadline(captureBarPart.load()).then(() => undefined), stillWanted);
    if (!here) throw new BarNotLoadedError('the recording bar could not load');
    if (!stillWanted()) return null;
  }
  return acquireMic();
}
