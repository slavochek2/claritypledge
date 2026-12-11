/**
 * @file use-recording-tap.ts
 * @description P1799: the recording a call reports its tracks to (RecordingTap). Held on the session from join; a tap
 * that arrives mid-call is told the current microphone, mute and camera at once. Kept out of use-call.ts, which imports
 * nothing that loads the call engine.
 */
import { useCallback, useLayoutEffect, useRef, type MutableRefObject } from 'react';
import type { CallRoom, Session } from './call-config';
import type { RecordingTap } from '@/lib/recording/recording-tap';

/** The tap, as the next join reads it, and the joined room (for the recording's uplink reads and nudges). */
export function useRecordingSide(recordingTap: RecordingTap | null, session: MutableRefObject<Session>): { tapRef: MutableRefObject<RecordingTap | null>; room: () => CallRoom | null } {
  const tapRef = useRef<RecordingTap | null>(null);
  useLayoutEffect(() => {
    tapRef.current = recordingTap;
    const s = session.current;
    if (s.tap === recordingTap || s.ending) return;
    s.tap = recordingTap;
    if (!recordingTap || !s.room) return;
    recordingTap.muted(s.muted);
    recordingTap.mic(s.clone);
    recordingTap.camera(s.cameraSource);
  }, [recordingTap, session]);
  const room = useCallback(() => session.current.room, [session]);
  return { tapRef, room };
}

/** A recording already running in this chat records from the published microphone, muted as the call is. */
export function tellTapJoined(s: Session, clone: MediaStreamTrack): void {
  s.tap?.muted(s.muted);
  s.tap?.mic(clone);
}
