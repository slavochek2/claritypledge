/**
 * @file room-capture-handles.ts
 * @description What room capture holds open for one capture: the microphone stream, the tap, the upload queue and the
 * lock. Split from room-capture-context.tsx (quality ratchet) so the P1777 microphone switch can share the type.
 */
import type { SliceRecorder } from '@/lib/audio/slice-recorder';
import type { CaptureLock } from './room-capture-core';
import type { StoredCapture } from './room-capture-storage';
import type { UploadJob } from './room-capture-uploads';

export interface MediaHandles {
  stream: MediaStream | null;
  slices: SliceRecorder | null;
  /** Set only while stopMedia stops the tap: the final archive chunk it emits synchronously is
   *  uploaded (as the last one) for a person's own End, and dropped otherwise. */
  tail: { record: StoredCapture | null; flush: boolean } | null;
  uploadQueue: UploadJob[];
  uploading: boolean;
  lock: CaptureLock | null;
  lastLoudAt: number;
  /** P1388: last time the input carried any signal at all (above SILENCE_RMS_FLOOR). */
  lastSignalAt: number;
  /** P1861: settles when the stopped run's final live piece (or end marker) has been sent, failed or dropped. The
   *  "this device has finished" report waits for it (bounded); null when no final piece was sent. */
  liveTail: Promise<void> | null;
  /** P1861: cancels what each live run still has to send. Sign-out, a refusal and teardown call them all: a run that a pause
   *  or a mute had already stopped may still have pieces queued. */
  liveRuns: Set<() => void>;
}

export function emptyHandles(): MediaHandles {
  return {
    stream: null, slices: null, tail: null, liveTail: null, liveRuns: new Set(),
    uploadQueue: [], uploading: false, lock: null, lastLoudAt: 0, lastSignalAt: 0,
  };
}

/** A stream whose track already ended (a flaky microphone died while starting) is released and reported lost: never
 *  "still recording" on a dead track (adversarial review 2, HIGH). True when it was dead. */
export function releaseDeadStream(h: MediaHandles, lost: () => void): boolean {
  if (!h.stream || h.stream.getTracks().every((t) => t.readyState !== 'ended')) return false;
  h.slices?.stop();
  h.slices = null;
  h.stream.getTracks().forEach((t) => t.stop());
  h.stream = null;
  lost();
  return true;
}
