/**
 * @file call-share.ts
 * @description P1780: screen sharing in a call. Loads with the engine (call-runtime.ts), never from the app shell.
 *
 * - Starting opens the browser's own chooser; a cancelled chooser is not an error (`startShare` returns 'cancelled').
 * - No sound: `audio: false`, and the pass never allows `screen_share_audio`.
 * - One size: 1280x720 at 5 pictures a second, at most 800 kbit/s, one layer (spec part 6).
 * - Stopping in the browser's own bar: the engine unpublishes a screen share whose track ended; the room's
 *   LocalTrackUnpublished event refreshes the call's state.
 * - D2: the newer share replaces the older; `shareOf` tells the sharer's own page to stop when it sees a newer one.
 */
import { ScreenSharePresets, Track, type VideoTrack } from 'livekit-client';
import type { CallRoom, CallShare, Session } from './call-config';
import { RELEASE_TIMEOUT_MS } from './call-config';

/** h720fps5: 1280x720, 5 pictures a second, 800 kbit/s. */
export const SHARE_PRESET = ScreenSharePresets.h720fps5;

const UNNAMED_SHARER = 'Someone'; // [copy] same as an unnamed tile

/** What one start ended in. 'refused': the browser or the server would not let it be sent. */
export type ShareStart = 'started' | 'cancelled' | 'refused';

function isCancel(e: unknown): boolean {
  const name = (e as { name?: unknown } | null)?.name;
  return name === 'NotAllowedError' || name === 'AbortError';
}

/** The screen-share tracks this page has published, as raw tracks (so a teardown can stop them without the engine). */
function localShareTracks(room: CallRoom): MediaStreamTrack[] {
  const out: MediaStreamTrack[] = [];
  for (const pub of room.localParticipant.getTrackPublications()) {
    if (pub.source === Track.Source.ScreenShare && pub.track) out.push(pub.track.mediaStreamTrack);
  }
  return out;
}

export async function startShare(s: Session, room: CallRoom, live: () => boolean): Promise<ShareStart> {
  try {
    // A share the server ended can still be published (muted). The engine would unmute that same track instead of
    // publishing a new one, and the sweep takes a returning ended track for a modified page (review round 3).
    await unpublishOldShares(room);
    const pub = await room.localParticipant.setScreenShareEnabled(
      true,
      {
        audio: false,
        systemAudio: 'exclude',
        selfBrowserSurface: 'exclude',
        resolution: { ...SHARE_PRESET.resolution, frameRate: SHARE_PRESET.encoding.maxFramerate },
        contentHint: 'text',
      },
      { screenShareEncoding: SHARE_PRESET.encoding, simulcast: false },
    );
    const track = pub?.track?.mediaStreamTrack;
    if (track) s.shareTracks.push(track);
    s.shareStartedAt = Date.now();
    if (!live()) {
      await stopShare(s, room);
      return 'cancelled';
    }
    return pub ? 'started' : 'refused';
  } catch (e) {
    // A chooser the person closed, or a capture the browser refused, leaves the call as it was.
    for (const t of localShareTracks(room)) t.stop();
    if (isCancel(e)) return 'cancelled';
    return 'refused';
  }
}

/** Removes every screen-share publication left on this page, waiting for each, so the next start is a new track. */
async function unpublishOldShares(room: CallRoom): Promise<void> {
  const old: MediaStreamTrack[] = [];
  for (const pub of room.localParticipant.getTrackPublications()) {
    if (pub.source === Track.Source.ScreenShare && pub.track) old.push(pub.track.mediaStreamTrack);
  }
  if (old.length === 0) return;
  for (const t of old) t.stop();
  // Bounded like stopShare (review round 4): a stalled connection must not keep the chooser from opening.
  await Promise.race([
    Promise.allSettled(old.map((t) => room.localParticipant.unpublishTrack(t, false))),
    new Promise((resolve) => setTimeout(resolve, RELEASE_TIMEOUT_MS)),
  ]);
}

/** Stops the capture first (the browser's sharing bar goes away at once), then unpublishes. Never throws. */
export async function stopShare(s: Session, room: CallRoom | null = s.room): Promise<void> {
  const all = new Set<MediaStreamTrack>(s.shareTracks.splice(0));
  if (room) for (const t of localShareTracks(room)) all.add(t);
  for (const t of all) t.stop();
  s.shareStartedAt = null;
  if (!room) return;
  await Promise.race([
    Promise.allSettled([...all].map((t) => Promise.resolve().then(() => room.localParticipant.unpublishTrack(t, false)))),
    new Promise((resolve) => setTimeout(resolve, RELEASE_TIMEOUT_MS)),
  ]);
}

/**
 * The share to show: the newest one this page has seen (D2). `seen` maps a track id to when this page first saw it,
 * kept on the session. `stopLocal` is true when this page is sharing and a newer share from someone else has started.
 */
type Candidate = CallShare & { at: number };

/** Every unmuted share in the room, with when this page first saw it; `mutedLocal` when this page's own is muted. */
function shareCandidates(room: CallRoom, s: Session): { candidates: Candidate[]; mutedLocal: boolean } {
  const now = Date.now();
  const candidates: Candidate[] = [];
  const live = new Set<string>();
  let mutedLocal = false;
  for (const p of [room.localParticipant, ...room.remoteParticipants.values()]) {
    const pub = p.getTrackPublication(Track.Source.ScreenShare);
    if (!pub) continue;
    const isLocal = p === room.localParticipant;
    const key = pub.trackSid || `${p.identity}:local`;
    // This page never mutes its own share; a muted one was ended by the server (a newer share, or too large). A share
    // seen muted that comes back unmuted was unmuted by a modified page: never shown, never the newest (review r4).
    if (pub.isMuted) { mutedLocal ||= isLocal; if (pub.trackSid) s.shareEnded.add(pub.trackSid); continue; }
    if (s.shareEnded.has(key)) continue;
    live.add(key);
    if (!s.shareSeen.has(key)) s.shareSeen.set(key, isLocal && s.shareStartedAt ? s.shareStartedAt : now);
    const video = pub.track ? (pub.track as VideoTrack) : null;
    candidates.push({ identity: p.identity, name: p.name?.trim() || UNNAMED_SHARER, isLocal, video, at: s.shareSeen.get(key) ?? now });
  }
  for (const k of [...s.shareSeen.keys()]) if (!live.has(k)) s.shareSeen.delete(k);
  return { candidates, mutedLocal };
}

export function shareOf(room: CallRoom, s: Session): { share: CallShare | null; sharing: boolean; stopLocal: boolean } {
  const { candidates, mutedLocal } = shareCandidates(room, s);
  candidates.sort((a, b) => b.at - a.at);
  const newest = candidates[0] ?? null;
  const sharing = mutedLocal || candidates.some((c) => c.isLocal);
  const stopLocal = mutedLocal || (sharing && !!newest && !newest.isLocal);
  const share = newest ? { identity: newest.identity, name: newest.name, isLocal: newest.isLocal, video: newest.video } : null;
  return { share, sharing, stopLocal };
}
