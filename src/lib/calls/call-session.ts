/**
 * @file call-session.ts
 * @description P1688: everything one call attempt has opened (`Session`) and the teardown of it.
 * Every attempt owns exactly one teardown, so a late finisher can only ever touch its own attempt.
 */
import { Track, type LocalAudioTrack } from 'livekit-client';
import { CAMERA_PUBLISH_ATTEMPTS, RELEASE_TIMEOUT_MS, isPublishTimeout, type CallFailure, type CallRoom, type RemoteAudio } from './call-engine';

/** Everything one attempt has opened, so one function can release it all, safely more than once. */
export interface Session {
  room: CallRoom | null;
  micStream: MediaStream | null;
  clone: MediaStreamTrack | null;
  videoTracks: MediaStreamTrack[];
  timers: ReturnType<typeof setTimeout>[];
  detach: (() => void)[];
  audio: Map<RemoteAudio, HTMLMediaElement>;
  /** Cancels this attempt's pass request and its retries. */
  abort: AbortController;
  /** The one teardown of this attempt. */
  release: Promise<void> | null;
  /** The one end of this attempt, state writes included. */
  ending: Promise<void> | null;
  /** Where the end lands. A person's Leave wins over any other reason that arrives during the release. */
  target: 'idle' | CallFailure;
  cameraBusy: boolean;
  micBusy: boolean;
  /** What the person last chose for their microphone; applied to any replacement clone. */
  muted: boolean;
  /**
   * A replacement microphone acquired by "ask again" and not yet promoted: teardown releases it. `engineTrack` is the
   * engine's own wrapper around the clone (P1711 D6), set before the publish starts, so a Mute pressed while the
   * publish is pending reaches the track the engine holds.
   */
  spare: { stream: MediaStream; clone: MediaStreamTrack; engineTrack?: LocalAudioTrack } | null;
}

export function emptySession(): Session {
  return {
    room: null, micStream: null, clone: null, videoTracks: [], timers: [], detach: [], audio: new Map(),
    abort: new AbortController(), release: null, ending: null, target: 'idle', cameraBusy: false, micBusy: false, muted: false, spare: null,
  };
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
  const all = new Set<MediaStreamTrack>(s.videoTracks.splice(0));
  if (room) {
    for (const pub of room.localParticipant.getTrackPublications()) {
      if (pub.kind === Track.Kind.Video && pub.track) all.add(pub.track.mediaStreamTrack);
    }
  }
  for (const t of all) t.stop(); // hardware first: the camera light goes off before anything can stall
  if (!room) return;
  const steps = [...all].map((t) => attempt(() => room.localParticipant.unpublishTrack(t, false)));
  await boundedBy(Promise.allSettled(steps), RELEASE_TIMEOUT_MS);
}

/** The synchronous half of a teardown: safe to run again, so a stream that arrives late is still stopped. */
function stopLocal(s: Session): void {
  s.abort.abort();
  for (const t of s.timers.splice(0)) clearTimeout(t);
  for (const d of s.detach.splice(0)) d();
  for (const [track, el] of s.audio) {
    try {
      track.detach(el);
    } catch {
      // the element is removed below either way
    }
    el.remove();
  }
  s.audio.clear();
  s.clone?.stop();
  s.micStream?.getTracks().forEach((t) => t.stop());
  s.spare?.clone.stop();
  s.spare?.stream.getTracks().forEach((t) => t.stop());
  s.videoTracks.forEach((t) => t.stop());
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
    const steps: Promise<unknown>[] = [releaseCamera(s, room)];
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
