/**
 * @file call-camera-size.ts
 * @description P1799: the size of the call's one camera opening, and of the copy the call sends.
 *
 * Measured on a real camera in Chrome: while any copy of an opening is live, asking for a larger picture leaves the
 * camera at 640x480; with no copy live it changes size. So a resize lets the call's copy go, changes the camera, then
 * sends a new copy (the other people's picture pauses about a third of a second). A fake camera does not show this.
 * A recorder writes the camera's own size, not the size its copy asks for, so a smaller recording also needs a resize.
 */
import { Track } from 'livekit-client';
import { CALL_CAMERA_CONSTRAINTS, type CallRoom, type Session } from './call-config';
import { boundedBy, releaseCamera } from './call-session';

/** A camera or connection that has not answered a change by then is taken as not doing it: later changes go on. */
const STEP_TIMEOUT_MS = 5000;

/**
 * P1799 review r1 (GLM 2): the copy the call sends keeps the call's own size (640x360) whatever a recording does to the
 * camera it was copied from. Chrome already holds a copy to the constraints it was made with; this says so to every
 * engine. A browser that refuses it keeps sending what it sends.
 */
export async function holdAtCallSize(sent: MediaStreamTrack): Promise<void> {
  await sent.applyConstraints?.(CALL_CAMERA_CONSTRAINTS).catch(() => undefined);
}

/** One change of the sent camera at a time: a resize and a camera switch both replace the published track. */
export function oneCameraChange<T>(s: Session, fn: () => Promise<T>): Promise<T> {
  const run = s.cameraChange.then(fn, fn);
  s.cameraChange = run.catch(() => undefined);
  return run;
}

/**
 * Changes `source`, the camera this call has open, to `want`. The caller has stopped its own copies first. False when
 * that camera is no longer the call's (off, switched, the call ended): nothing it made is left open then.
 */
export function resizeCamera(s: Session, room: CallRoom, source: MediaStreamTrack, want: MediaTrackConstraints): Promise<boolean> {
  return oneCameraChange(s, async () => {
    const ours = () => s.cameraSource === source;
    const mine = () => ours() && source.readyState === 'live';
    // Nothing is being sent any more: off and said so, rather than a frozen picture. A camera that is no longer the
    // call's was let go by whoever took it away.
    const lost = async () => {
      if (!ours()) return false;
      await releaseCamera(s, room);
      s.cameraLost?.();
      return false;
    };
    const published = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
    if (!mine() || !published) return false;
    for (const t of s.videoTracks.splice(0)) if (t !== source) t.stop();
    s.videoTracks.push(source);
    // A camera that cannot reach the size keeps its own; the call still needs its copy back.
    await boundedBy(source.applyConstraints({ ...source.getConstraints?.(), ...want }), STEP_TIMEOUT_MS);
    if (!mine()) return lost();
    let sent: MediaStreamTrack | null = null;
    try {
      sent = source.clone();
      s.videoTracks.push(sent); // from here every release stops it
      await boundedBy(holdAtCallSize(sent), STEP_TIMEOUT_MS);
      if (!mine()) return lost();
      let replaced = false;
      await boundedBy(Promise.resolve(published.replaceTrack(sent, true)).then(() => { replaced = true; }), STEP_TIMEOUT_MS);
      if (!replaced) return lost();
    } catch {
      return lost();
    }
    return mine() || lost();
  });
}
