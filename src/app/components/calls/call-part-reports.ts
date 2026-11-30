/**
 * @file call-part-reports.ts
 * @description P1711: what Sentry hears when one of the call screen's optional parts fails (call-part-boundary.tsx).
 * Each part is reported once per page load (review round 33, Codex 5). The chat panel's boundary mounts again on every
 * Chat press, so a part that keeps failing would otherwise send one event per press; with this, the call screen sends at
 * most two events per page load, one per part, which the Cost Budget counts against Sentry's monthly error quota.
 */
import * as Sentry from '@sentry/react';
import { isChunkErrorMessage } from '@/lib/chunk-error';
import { isNetworkBlip } from '@/lib/network-blip';

const reported = new Set<string>();

export function reportCallPartFailure(error: unknown, part: string): void {
  // A part this tab could not download after a new deploy is the expected stale-tab case, not an application error
  // (src/lib/chunk-error.ts); the fallback still shows (review round 24).
  if (error instanceof Error && isChunkErrorMessage(error.message)) return;
  // A network failure is a blip, not an application error, and must not use up the part's one report, so a later real
  // defect in the same part is still heard (review round 50, Codex 4; decisions.md, the shared network-blip check). Only a
  // message naming a network failure counts: the shared check also takes an empty message as one, and a render that throws
  // an Error with no message is a defect to report (round 51, Codex 3).
  if (error instanceof Error && error.message !== '' && isNetworkBlip(error)) return;
  if (reported.has(part)) return;
  reported.add(part);
  Sentry.captureException(error, { tags: { feature: 'p1711-call-screen', part } });
}

/** Tests only: a fresh page load. */
export function forgetCallPartReports(): void {
  reported.clear();
}
