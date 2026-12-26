/**
 * @file call-session.ts
 * @description P1688: everything one call attempt has opened (`Session`) and the teardown of it.
 * Every attempt owns exactly one teardown, so a late finisher can only ever touch its own attempt.
 */
import { Track } from 'livekit-client';
import { setCallMuted } from '@/lib/audio/call-mute-signal';
import { CAMERA_PUBLISH_ATTEMPTS, RELEASE_TIMEOUT_MS, isPublishTimeout, tilesOf, type CallRoom, type CallTile } from './call-engine';
import type { Session } from './call-config';
import { stopShare } from './call-share';

// P1749: the session's shape and its empty value live in call-config.ts, which the app shell can load without the engine.
export { emptySession, type Session } from './call-config';

/** P1799: tells the recording about a track change. A recording that throws never stops the call's own step. */
export function tellTap(s: Session, fn: (tap: NonNullable<Session['tap']>) => void): void {
  if (!s.tap) return;
  try {
    fn(s.tap);
  } catch {
    // the recording handles its own failures; the call goes on
  }
}

/**
 * P1865 §2: the server muted this person's microphone (the host pressed Mute). It counts as the person's own mute, by the
 * same state steps as a press: the session, the shared signal (transcript), the recording, the copies of the microphone
 * (including a replacement being published, whose wrapper the engine holds), the button and the tiles. Because it is the
 * session's choice, a publish, a switch or an ask-again still pending reads it and does not turn the sound back on.
 */
export function hostMuteSteps(s: Session, muteKey: symbol, setMuted: (m: boolean) => void, setTiles: (t: CallTile[]) => void, notify: () => void): void {
  s.muted = true;
  setCallMuted(muteKey, true);
  tellTap(s, (t) => t.muted(true));
  if (s.clone) s.clone.enabled = false;
  if (s.spare) {
    s.spare.clone.enabled = false;
    void attempt(() => s.spare?.engineTrack?.mute()).catch(() => undefined);
  }
  setMuted(true);
  if (s.room) setTiles(tilesOf(s.room, true));
  notify();
}

/** Runs `fn`, turning a throw into a rejection, so a step that throws cannot stop the steps after it. */
export function attempt(fn: () => unknown): Promise<unknown> {
  try {
    return Promise.resolve(fn());
  } catch (e) {
    return Promise.reject(e);
  }
}

/** Resolves when `p` settles or after `ms`, whichever is first. Never rejects. */
export function boundedBy(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    p.then(done, done);
  });
}

/**
 * Sends an opened camera track into the call; true when the server confirmed it. When the engine gives up on its
 * fixed wait, the camera is asked for again with a fresh copy (a new track id, so a late answer to the dropped
 * request cannot settle this one) and the dropped copy is stopped. A camera that ended during the wait (unplugged,
 * permission withdrawn), a copy that cannot be made, any other refusal, or a call that moved on, returns false:
 * the caller releases the camera.
 */
export async function publishCamera(s: Session, room: CallRoom, track: MediaStreamTrack, live: () => boolean): Promise<boolean> {
  let sent = track;
  for (let attempt = 1; ; attempt += 1) {
    try {
      await room.localParticipant.publishTrack(sent, { source: Track.Source.Camera });
      return true;
    } catch (e) {
      const again = isPublishTimeout(e) && attempt < CAMERA_PUBLISH_ATTEMPTS && live() && s.videoTracks.includes(sent) && sent.readyState === 'live';
      const next = again ? freshCopy(sent) : null;
      if (!next) return false;
      s.videoTracks.push(next);
      s.videoTracks.splice(s.videoTracks.indexOf(sent), 1);
      sent.stop();
      sent = next;
    }
  }
}

function freshCopy(t: MediaStreamTrack): MediaStreamTrack | null {
  try {
    return t.clone();
  } catch {
    return null;
  }
}

/** Stops every video track this call opened or published, then unpublishes them. Never throws, never waits for ever. */
export async function releaseCamera(s: Session, room: CallRoom | null = s.room): Promise<void> {
  // P1799: a recording's copy of the camera stops in this same step, before the call's own.
  if (s.cameraSource) {
    s.cameraSource = null;
    tellTap(s, (t) => t.camera(null, null));
  }
  const all = new Set<MediaStreamTrack>(s.videoTracks.splice(0));
  if (room) {
    for (const pub of room.localParticipant.getTrackPublications()) {
      // P1780: the camera only; a screen share is its own (call-share.ts).
      if (pub.source === Track.Source.Camera && pub.track) all.add(pub.track.mediaStreamTrack);
    }
  }
  for (const t of all) t.stop(); // hardware first: the camera light goes off before anything can stall
  if (!room) return;
  const steps = [...all].map((t) => attempt(() => room.localParticipant.unpublishTrack(t, false)));
  await boundedBy(Promise.allSettled(steps), RELEASE_TIMEOUT_MS);
}

/** The page's side of the engine room in use: its listeners and the sound elements of the people in it. */
export function letGoOfRoom(s: Session): void {
  for (const d of s.roomDetach.splice(0)) d();
  for (const [track, el] of s.audio) {
    try {
      track.detach(el);
    } catch {
      // the element is removed below either way
    }
    el.remove();
  }
  s.audio.clear();
}

/** The synchronous half of a teardown: safe to run again, so a stream that arrives late is still stopped. */
function stopLocal(s: Session): void {
  // P1799: the recording's copies stop first, in the same step as the call's tracks below.
  if (s.tap) {
    const tap = s.tap;
    s.tap = null;
    s.cameraSource = null;
    try {
      tap.ended();
    } catch {
      // the call's own teardown goes on whatever the recording does
    }
  }
  s.abort.abort();
  for (const t of s.timers.splice(0)) clearTimeout(t);
  for (const d of s.detach.splice(0)) d();
  letGoOfRoom(s);
  s.clone?.stop();
  s.micStream?.getTracks().forEach((t) => t.stop());
  s.spare?.clone.stop();
  s.spare?.stream.getTracks().forEach((t) => t.stop());
  s.videoTracks.forEach((t) => t.stop());
  // P1780: leaving ends the share; the engine's disconnect leaves local tracks running.
  s.shareTracks.forEach((t) => t.stop());
}

/**
 * Releases everything this attempt opened. Tracks are stopped first and synchronously, so an unmount
 * (which cannot await) still lets go; the connection is closed without waiting for the unpublish,
 * and no step waits on another. One teardown per attempt: a second call returns the same promise.
 */
export function releaseSession(s: Session): Promise<void> {
  stopLocal(s);
  s.release ??= (async () => {
    const room = s.room;
    if (!room) return;
    const clone = s.clone;
    const steps: Promise<unknown>[] = [releaseCamera(s, room), stopShare(s, room)];
    if (clone) steps.push(attempt(() => room.localParticipant.unpublishTrack(clone, false)));
    steps.push(attempt(() => room.disconnect(false)));
    await boundedBy(Promise.allSettled(steps), RELEASE_TIMEOUT_MS);
  })();
  return s.release;
}

/** A teardown for an attempt that was ended while a wait was still in flight: also closes a connection that finished opening late. */
export async function releaseLate(s: Session): Promise<void> {
  const room = s.room;
  const published = [s.clone, s.spare?.clone].filter((t): t is MediaStreamTrack => !!t);
  await releaseSession(s);
  if (!room) return;
  // A publish that was in flight when the attempt ended resolved afterwards: take it back, and close the connection again.
  const steps = [...published.map((t) => attempt(() => room.localParticipant.unpublishTrack(t, false))), attempt(() => room.disconnect(false))];
  await boundedBy(Promise.allSettled(steps), RELEASE_TIMEOUT_MS);
}
