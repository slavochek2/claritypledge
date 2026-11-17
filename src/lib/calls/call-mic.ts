/**
 * @file call-mic.ts
 * @description P1688: the steps of "ask again" for a lost microphone. Plain functions that take the
 * attempt and the state writers; the hook in use-call.ts owns the gate, the busy flag and the writes' owner.
 */
import { Track, type LocalAudioTrack } from 'livekit-client';
import { RELEASE_TIMEOUT_MS, tilesOf, type CallRoom, type CallTile, type UseCallDeps } from './call-engine';
import { attempt, boundedBy, type Session } from './call-session';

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
  old?.stop();
  oldStream?.getTracks().forEach((t) => t.stop());
  const retiring = old ? boundedBy(attempt(() => room.localParticipant.unpublishTrack(old, false)), RELEASE_TIMEOUT_MS) : null;
  return { spare: { stream, fresh }, retiring };
}

/**
 * The engine switches a raw track it publishes back ON (it sets `enabled = !isMuted` when it wraps one),
 * so a person who chose Mute must never have a raw track published: wrap it as the engine's own
 * user-provided track and mute THAT before it is published, so it goes out already muted.
 */
async function muteBeforePublish(c: MicCtx, fresh: MediaStreamTrack): Promise<LocalAudioTrack> {
  const engineTrack = c.depsRef.current.wrapMicTrack(fresh);
  try {
    await engineTrack.mute();
  } catch {
    fresh.enabled = false; // the clone itself is still silent
  }
  return engineTrack;
}

/** Publishes the replacement. Null when the publish failed; otherwise the engine's track when it is known (the wrapped one is kept). */
async function publishReplacement(
  room: CallRoom,
  toPublish: MediaStreamTrack | LocalAudioTrack,
  engineTrack: LocalAudioTrack | undefined,
): Promise<{ engineTrack: LocalAudioTrack | undefined } | null> {
  try {
    const published = await room.localParticipant.publishTrack(toPublish, { source: Track.Source.Microphone });
    return { engineTrack: engineTrack ?? (published?.track as LocalAudioTrack | undefined) };
  } catch {
    return null;
  }
}

/** Makes the published replacement this attempt's microphone and settles the final state. */
async function promoteReplacement(c: MicCtx, p: Spare, engineTrack: LocalAudioTrack | undefined, mutedAtPublish: boolean): Promise<void> {
  const { s, room, live } = c;
  const { stream, fresh } = p;
  s.clone = fresh;
  s.micStream = stream;
  s.spare = null;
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
  const mutedAtPublish = s.muted;
  let engineTrack: LocalAudioTrack | undefined;
  let toPublish: MediaStreamTrack | LocalAudioTrack = spare.fresh;
  if (mutedAtPublish) {
    engineTrack = await muteBeforePublish(c, spare.fresh);
    toPublish = engineTrack;
    if (!live()) return dropSpare(s, spare);
  }
  const published = await publishReplacement(room, toPublish, engineTrack);
  if (!published) return dropSpare(s, spare);
  if (!live()) {
    dropSpare(s, spare);
    void attempt(() => room.localParticipant.unpublishTrack(spare.fresh, false));
    return;
  }
  await promoteReplacement(c, spare, published.engineTrack, mutedAtPublish);
}
