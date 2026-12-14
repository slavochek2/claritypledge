/**
 * @file room-capture-plan-limit.ts
 * @description P1822: transcribe-slice answers 402 `plan_limit` when the month's transcription on the plan is used up.
 * The capture stops (as for a refusal) and, because the capture bar goes away with it, this small store keeps the
 * notice on screen until the person dismisses it.
 */
import { useSyncExternalStore } from 'react';
import { checkPlanUsage } from '@/app/components/plans/plan-usage-warning';
import { isHardStopError } from './room-capture-storage';

/** The slice sender's error text for a 402 plan_limit: `transcribe-slice 402: plan_limit`. */
export function isPlanLimitError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /transcribe-slice 402\b/.test(message);
}

/**
 * Why a failed slice stops the capture, or null when it does not. The plan limit also raises its notice, since the
 * capture bar goes away with the stop.
 */
export function hardStopReason(err: unknown): 'plan limit' | 'slice refused' | null {
  if (isPlanLimitError(err)) {
    signalTranscriptionPlanLimit();
    return 'plan limit';
  }
  return isHardStopError(err) ? 'slice refused' : null;
}

/** Stops the capture when the slice error calls for it (see hardStopReason); true when it did. */
export function stoppedFor(err: unknown, stop: (reason: string) => void): boolean {
  const reason = hardStopReason(err);
  if (reason) stop(reason);
  return reason !== null;
}

/** An accepted slice used up transcription time, so the early warning is checked after it (P1845). */
export async function thenCheckUsage<T>(sent: Promise<T>, userId: string | undefined): Promise<T> {
  const told = await sent;
  void checkPlanUsage('transcription', userId);
  return told;
}

let shown = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function signalTranscriptionPlanLimit(): void {
  if (shown) return;
  shown = true;
  emit();
}

export function dismissTranscriptionPlanLimit(): void {
  if (!shown) return;
  shown = false;
  emit();
}

export function useTranscriptionPlanLimit(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => shown,
    () => false,
  );
}
