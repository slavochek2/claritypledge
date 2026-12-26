/**
 * @file call-mic.ts
 * @description P1688: the steps of "ask again" for a lost microphone. Plain functions that take the
 * attempt and the state writers; the hook in use-call.ts owns the gate, the busy flag and the writes' owner.
 */
import { Track, type LocalAudioTrack } from 'livekit-client';
import { RELEASE_TIMEOUT_MS, tilesOf, type CallRoom, type CallTile, type UseCallDeps } from './call-engine';
import { attempt, boundedBy, publishCamera, releaseCamera, tellTap, type Session } from './call-session';
import { trackDeviceId } from './call-devices';
import { holdAtCallSize, oneCameraChange, resizeCamera } from './call-camera-size';

/** What the steps need from the hook. `depsRef` is read at each use, never captured earlier. */
export interface MicCtx {
  s: Session;
  room: CallRoom;
  live: () => boolean;
  depsRef: { readonly current: UseCallDeps };
  watchMic: (s: Session, clone: MediaStreamTrack) => void;
  setLost: (lost: boolean) => void;
  setMuted: (muted: boolean) => void;
  setTiles: (tiles: CallTile[]) => void;
}

/** A replacement microphone: its stream and the clone this call would publish. */
interface Spare {
  stream: MediaStream;
  fresh: MediaStreamTrack;
}

/** Lets go of a replacement that will not be promoted. */
function dropSpare(s: Session, p: Spare): void {
  p.fresh.stop();
  p.stream.getTracks().forEach((t) => t.stop());
  if (s.spare?.clone === p.fresh) s.spare = null;
}

/**
 * Acquires the replacement and takes ownership of it, then stops the dead track and starts its
 * bounded unpublish. Null when there is nothing to publish (the lost message stays). `retiring` is
 * the unpublish wait, or null when there was no old track.
 */
async function acquireAndRetire(c: MicCtx): Promise<{ spare: Spare; retiring: Promise<void> | null } | null> {
  const { s, room, live, depsRef } = c;
  let stream: MediaStream;
  try {
    stream = await depsRef.current.acquireMic();
  } catch {
    return null; // the lost message stays
  }
  const fresh = stream.getAudioTracks()[0]?.clone();
  if (!fresh || !live()) {
    fresh?.stop();
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }
  // The replacement belongs to the attempt from this line on, before any wait: a Leave during any
  // of the waits below stops it with everything else. Applies what the person last chose.
  fresh.enabled = !s.muted;
  s.spare = { stream, clone: fresh };
  // The dead track goes first: publishing a second microphone beside it is not what we want.
  const old = s.clone;
  const oldStream = s.micStream;
  if (old) tellTap(s, (t) => t.mic(null)); // P1799: the recording's copy of it goes in the same step
  old?.stop();
  oldStream?.getTracks().forEach((t) => t.stop());
  const retiring = old ? boundedBy(attempt(() => room.localParticipant.unpublishTrack(old, false)), RELEASE_TIMEOUT_MS) : null;
  return { spare: { stream, fresh }, retiring };
}

/**
 * The engine switches a raw track it publishes back ON (it sets `enabled = !isMuted` when it wraps one), so a
 * replacement is never published raw (P1711 D6): it is wrapped as the engine's own user-provided track first, and
 * the wrapper is recorded on the spare BEFORE anything waits, so a Mute pressed during the publish reaches it.
 * A person who chose Mute has the wrapper muted before the publish, so it goes out already muted.
 */
async function wrapBeforePublish(c: MicCtx, fresh: MediaStreamTrack): Promise<LocalAudioTrack> {
  const engineTrack = c.depsRef.current.wrapMicTrack(fresh);
  if (c.s.spare?.clone === fresh) c.s.spare.engineTrack = engineTrack;
  if (!c.s.muted) return engineTrack;
  fresh.enabled = false; // silent at once, before the engine answers
  try {
    await engineTrack.mute();
  } catch {
    // the clone itself is still silent
  }
  return engineTrack;
}

/** Publishes the wrapped replacement. False when the publish failed. */
async function publishReplacement(room: CallRoom, engineTrack: LocalAudioTrack): Promise<boolean> {
  try {
    await room.localParticipant.publishTrack(engineTrack, { source: Track.Source.Microphone });
    return true;
  } catch {
    return false;
  }
}

/** Makes the published replacement this attempt's microphone and settles the final state. */
async function promoteReplacement(c: MicCtx, p: Spare, engineTrack: LocalAudioTrack | undefined, mutedAtPublish: boolean): Promise<void> {
  const { s, room, live } = c;
  const { stream, fresh } = p;
  s.clone = fresh;
  s.micStream = stream;
  s.spare = null;
  tellTap(s, (t) => t.mic(fresh));
  c.watchMic(s, fresh);
  // The person may have pressed Mute or Unmute while the publish was pending: bring the engine in line.
  if (s.muted !== mutedAtPublish) {
    try {
      await (s.muted ? engineTrack?.mute() : engineTrack?.unmute());
    } catch {
      // the engine could not say so; the clone is set from the person's latest choice below
    }
  }
  if (!live() || s.clone !== fresh) return;
  fresh.enabled = !s.muted;
  c.setLost(false);
  c.setMuted(s.muted);
  c.setTiles(tilesOf(room, s.muted));
}

/** The whole "ask again": acquire, retire the old track, publish the new one, settle. */
export async function reacquireMicSteps(c: MicCtx): Promise<void> {
  const { s, room, live } = c;
  const got = await acquireAndRetire(c);
  if (!got) return;
  const { spare, retiring } = got;
  if (retiring) await retiring;
  if (!live()) return dropSpare(s, spare); // never publish after the attempt ended
  const engineTrack = await wrapBeforePublish(c, spare.fresh);
  if (!live()) return dropSpare(s, spare);
  // What the engine holds at the moment of publish; a press during the publish is brought in line on promotion.
  const mutedAtPublish = engineTrack.isMuted;
  if (!(await publishReplacement(room, engineTrack))) return dropSpare(s, spare);
  if (!live()) {
    dropSpare(s, spare);
    void attempt(() => room.localParticipant.unpublishTrack(spare.fresh, false));
    return;
  }
  await promoteReplacement(c, spare, engineTrack, mutedAtPublish);
}

/**
 * P1777 D1: a microphone chosen by hand during the call. The new device is already open (mic-owner opened it first);
 * here the published track's source is swapped in place, so the other people hear the new microphone on the same
 * publication, and the person's mute choice carries over (a switch never unmutes). A failed swap stops the new copy and
 * keeps the old one. Also ends "microphone lost": the dead track is swapped for a live one.
 */
export async function switchMicSteps(c: MicCtx, take: () => MediaStream): Promise<boolean> {
  const { s, room, live } = c;
  const published = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track as LocalAudioTrack | undefined;
  if (!published) return false;
  const stream = take();
  const fresh = stream.getAudioTracks()[0]?.clone();
  const dropNew = () => {
    fresh?.stop();
    stream.getTracks().forEach((t) => t.stop());
  };
  if (!fresh) {
    dropNew();
    return false;
  }
  fresh.enabled = !s.muted;
  try {
    await published.replaceTrack(fresh, true);
  } catch {
    dropNew();
    return false;
  }
  // Left while the swap was pending (review: Codex 4): teardown already stopped what the session held, so the new copy
  // would stay open on a retired call. Let it go here.
  if (!live()) {
    dropNew();
    return false;
  }
  const old = s.clone;
  const oldStream = s.micStream;
  s.clone = fresh;
  s.micStream = stream;
  tellTap(s, (t) => t.mic(fresh)); // P1799: the recording moves to the new microphone before the old one stops
  old?.stop();
  oldStream?.getTracks().forEach((t) => t.stop());
  c.watchMic(s, fresh);
  fresh.enabled = !s.muted; // a press during the swap: the latest choice
  c.setLost(false);
  c.setMuted(s.muted);
  c.setTiles(tilesOf(room, s.muted));
  return true;
}

/**
 * P1777 D1: a camera chosen by hand while the camera is on. `track` is the new camera, already open; the published video
 * is swapped in place and the old camera stopped. False (the new track stopped, the old one kept) when the swap failed.
 */
export function switchCameraSteps(s: Session, room: CallRoom, track: MediaStreamTrack, live: () => boolean = () => true): Promise<boolean> {
  return oneCameraChange(s, () => swapCamera(s, room, track, live)); // P1799: never while a recording resizes the old one
}

/**
 * P1857 R4: the same switch on a phone that holds one camera at a time. The camera in use (and a recording's copy of it) is
 * let go first, then the chosen one opens; if it does not, the one before comes back. Everybody sees a still picture for
 * about a second. True only when the chosen camera is the one shown; with neither opening, the camera is off and says so.
 */
export function switchCameraAlone(s: Session, room: CallRoom, chosen: string, open: (id: string) => Promise<MediaStreamTrack>, live: () => boolean): Promise<boolean> {
  return oneCameraChange(s, async () => {
    const before = trackDeviceId(s.videoTracks[s.videoTracks.length - 1]);
    if (!live() || s.videoTracks.length === 0) return false;
    s.cameraSource = null;
    tellTap(s, (t) => t.camera(null, null));
    for (const t of s.videoTracks) t.stop(); // they stay listed: the camera still counts as on until one replaces them
    const left = () => !live() || s.videoTracks.length === 0;
    let opened = false;
    for (const id of before ? [chosen, before] : [chosen]) {
      const track = await open(id).catch(() => null);
      if (left()) {
        track?.stop(); // left while it opened
        return false;
      }
      opened ||= !!track;
      if (track && (await swapCamera(s, room, track, live))) return id === chosen;
      if (left()) return false;
    }
    await releaseCamera(s, room);
    s.cameraLost?.(!opened);
    return false;
  });
}

async function swapCamera(s: Session, room: CallRoom, track: MediaStreamTrack, live: () => boolean): Promise<boolean> {
  const published = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
  // P1799: the call sends a copy of the camera, so a recording can raise the source without changing the call's data.
  let sent: MediaStreamTrack;
  try {
    sent = track.clone();
  } catch {
    track.stop();
    return false;
  }
  // Listed from here, so a Leave during the steps below stops them at once, not when the steps are done.
  s.videoTracks.push(track, sent);
  const dropNew = () => {
    for (const t of [sent, track]) {
      t.stop();
      const at = s.videoTracks.indexOf(t);
      if (at >= 0) s.videoTracks.splice(at, 1);
    }
  };
  await holdAtCallSize(sent);
  if (!published || !live()) {
    dropNew();
    return false;
  }
  try {
    await published.replaceTrack(sent, true);
  } catch {
    dropNew();
    return false;
  }
  if (!live()) {
    dropNew(); // left while the swap was pending: teardown already stopped the session's cameras
    return false;
  }
  s.cameraSource = track;
  tellTap(s, (t) => t.camera(track, (want) => resizeCamera(s, room, track, want))); // the recording's copy of the old camera stops before the old camera does
  for (const old of s.videoTracks.splice(0)) if (old !== track && old !== sent) old.stop();
  s.videoTracks.push(track, sent);
  return true;
}

/**
 * Publishes this call's microphone copy (P1711). A mute chosen before the call (while it rang, or pressed while it
 * connects) holds from the first publish: the engine switches a raw track it wraps back on, so a muted start publishes
 * the engine's own wrapper, muted before the publish (the replacement path below does the same). Then the published
 * track follows the latest choice: each pass reads the choice again, and the loop ends once a pass finds nothing new
 * (review round 2, Codex 12; review round 3, Gemini 9: no fixed cap). False when the attempt went stale meanwhile.
 */
export async function publishMic(room: CallRoom, clone: MediaStreamTrack, mine: Session, wrap: UseCallDeps['wrapMicTrack'], stale: () => boolean): Promise<boolean> {
  const publishedMuted = mine.muted;
  if (publishedMuted) {
    clone.enabled = false;
    const engineTrack = wrap(clone);
    try {
      await engineTrack.mute();
    } catch {
      // the clone itself is still silent
    }
    if (stale()) return false;
    await room.localParticipant.publishTrack(engineTrack, { source: Track.Source.Microphone });
  } else {
    await room.localParticipant.publishTrack(clone, { source: Track.Source.Microphone });
  }
  if (stale()) return false;
  const published = room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track as LocalAudioTrack | undefined;
  let applied = publishedMuted;
  while (published && mine.muted !== applied) {
    const want = mine.muted;
    try {
      await (want ? published.mute() : published.unmute());
    } catch {
      // the clone below still carries the choice
    }
    applied = want;
    if (stale()) return false;
  }
  clone.enabled = !mine.muted;
  return true;
}

/**
 * A Mute or Unmute in the call. P1711 D6: a Mute switches the call's copies off NOW, before anything waits on the
 * engine, and goes to a pending replacement's wrapper too (the engine holds that one, not the raw clone). Whatever the
 * engine did, and however many presses landed meanwhile, the clone, the hook state and the tile all follow the
 * person's LATEST choice (read after the wait, not the one this press started with). `live` is false once the attempt
 * moved on or is ending.
 */
export async function muteSteps(s: Session, clone: MediaStreamTrack, live: () => boolean, setMuted: (m: boolean) => void, setTiles: (t: CallTile[]) => void): Promise<void> {
  const track = s.room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.track as LocalAudioTrack | undefined;
  const target = !s.muted;
  s.muted = target;
  tellTap(s, (t) => t.muted(target)); // P1799: muted means not recorded, from this step
  if (target) {
    clone.enabled = false;
    if (s.spare) s.spare.clone.enabled = false;
  }
  const spareTrack = s.spare?.engineTrack;
  try {
    const steps = [track, spareTrack !== track ? spareTrack : undefined].filter((t): t is LocalAudioTrack => !!t);
    await Promise.all(steps.map((t) => (target ? t.mute() : t.unmute())));
  } catch {
    // The engine could not say so; the person's choice still holds on the track itself (set below).
  }
  if (!live()) return;
  const latest = s.muted;
  tellTap(s, (t) => t.muted(latest));
  if (s.clone === clone) clone.enabled = !latest;
  // A replacement being published follows the person's choice at once, not only when it is promoted.
  if (s.spare) s.spare.clone.enabled = !latest;
  setMuted(latest);
  if (s.room) setTiles(tilesOf(s.room, latest));
}

// --- Turning the camera on (moved out of use-call.ts unchanged, P1799's copy added): open the camera, make the copy the
// call sends, publish it. P1799: the call sends a copy of the camera held at the call's size; the opening itself is the
// source a recording raises and copies. Both are the session's, so every release stops both.

/** What the call screen shows of the camera; the steps set it only while their call is still the live one. */
export interface CameraView {
  setCameraError: (v: boolean) => void;
  setCameraSendFailed: (v: boolean) => void;
  setCameraOn: (v: boolean) => void;
  setTiles: (t: CallTile[]) => void;
}

function sendFailed(live: () => boolean, view: CameraView): void {
  if (!live()) return;
  // The camera opened; it is the sending that failed, whatever the reason.
  view.setCameraError(true);
  view.setCameraSendFailed(true);
}

/** Opens the camera; null (and the error shown) when it cannot open, or the call moved on meanwhile. */
async function openTrack(openCamera: () => Promise<MediaStream>, live: () => boolean, view: CameraView): Promise<{ stream: MediaStream; track: MediaStreamTrack } | null> {
  let stream: MediaStream;
  try {
    stream = await openCamera();
  } catch {
    if (live()) view.setCameraError(true);
    return null;
  }
  const track = stream.getVideoTracks()[0];
  if (!track || !live()) {
    stream.getTracks().forEach((t) => t.stop());
    if (!track && live()) view.setCameraError(true);
    return null;
  }
  return { stream, track };
}

export async function cameraOnSteps(s: Session, room: CallRoom, openCamera: () => Promise<MediaStream>, live: () => boolean, view: CameraView): Promise<void> {
  const opened = await openTrack(openCamera, live, view);
  if (!opened) return;
  const { stream, track } = opened;
  let sent: MediaStreamTrack;
  try {
    sent = track.clone();
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    sendFailed(live, view); // no copy to send
    return;
  }
  await holdAtCallSize(sent);
  s.videoTracks.push(track, sent);
  s.cameraSource = track;
  if (!(await publishCamera(s, room, sent, live))) {
    stream.getTracks().forEach((t) => t.stop());
    await releaseCamera(s, room);
    sendFailed(live, view);
    return;
  }
  if (!live()) {
    await releaseCamera(s, room);
    return;
  }
  view.setCameraOn(true);
  view.setTiles(tilesOf(room, s.muted));
  bindCamera(s, room, track, live, view);
}

/** What a recording's resize and a lost camera do, for the engine room the camera is sent into (P1908: again after a move). */
export function bindCamera(s: Session, room: CallRoom, track: MediaStreamTrack, live: () => boolean, view: CameraView): void {
  s.cameraLost = (unopened = false) => {
    if (!live()) return;
    view.setCameraOn(false);
    if (unopened) view.setCameraError(true);
    else sendFailed(live, view);
    view.setTiles(tilesOf(room, s.muted));
  };
  if (s.cameraSource === track) tellTap(s, (t) => t.camera(track, (want) => resizeCamera(s, room, track, want)));
}
