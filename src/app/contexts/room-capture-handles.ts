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
}

export function emptyHandles(): MediaHandles {
  return {
    stream: null, slices: null, tail: null,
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
