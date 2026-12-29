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
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { ScreenSharePresets, Track, type VideoTrack } from 'livekit-client';
import type { CallRoom, CallShare, Session } from './call-config';
import { RELEASE_TIMEOUT_MS } from './call-config';

/** h720fps5: 1280x720, 5 pictures a second, 800 kbit/s. */
export const SHARE_PRESET = ScreenSharePresets.h720fps5;

let UNNAMED_SHARER = follow(() => t`Someone`, (words) => { UNNAMED_SHARER = words; }); // [copy] same as an unnamed tile

/** What one start ended in. 'refused': the browser or the server would not let it be sent. */
export type ShareStart = 'started' | 'cancelled' | 'refused';

/** A chooser the person closed. Chrome on a Mac without the Screen Recording permission throws the same error name
 *  with "by system" in its message: that is a refusal, so the person is told (review round 7). */
function isCancel(e: unknown): boolean {
  const err = e as { name?: unknown; message?: unknown } | null;
  if (typeof err?.message === 'string' && /by system/i.test(err.message)) return false;
  return err?.name === 'NotAllowedError' || err?.name === 'AbortError';
}

/** Outside Safari the engine asks for the size as `ideal`, so a browser may capture the whole screen. The size is
 *  capped before publishing; a capture still larger is refused here rather than ended (and revoked) by the server
 *  (review round 7). True when the track fits 1280x720 in either orientation. */
async function capSize(t: MediaStreamTrack): Promise<boolean> {
  const { width: W, height: H } = SHARE_PRESET.resolution;
  try {
    await t.applyConstraints({ width: { max: W }, height: { max: H }, frameRate: { max: SHARE_PRESET.encoding.maxFramerate ?? 5 } });
  } catch {
    // Judged by the size it now has.
  }
  const { width, height } = t.getSettings();
  if (typeof width !== 'number' || typeof height !== 'number') return true;
  return Math.max(width, height) <= W && Math.min(width, height) <= H;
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
    // publishing a new one, and the sweep takes a returning ended track for a modified page (review round 3). Still
    // there after the bounded wait: refused, so the person presses again rather than reviving it (review round 5).
    if (!(await unpublishOldShares(room))) return 'refused';
    // Capture, cap the size, then publish: always a new track, never an old publication unmuted.
    const created = await room.localParticipant.createScreenTracks({
      audio: false,
      systemAudio: 'exclude',
      selfBrowserSurface: 'exclude',
      resolution: { ...SHARE_PRESET.resolution, frameRate: SHARE_PRESET.encoding.maxFramerate },
      contentHint: 'text',
    });
    for (const t of created) s.shareTracks.push(t.mediaStreamTrack);
    const video = created.find((t) => t.kind === Track.Kind.Video);
    if (!video || !(await capSize(video.mediaStreamTrack))) {
      for (const t of created) t.mediaStreamTrack.stop();
      s.shareTracks.length = 0;
      return 'refused';
    }
    const pub = await room.localParticipant.publishTrack(video, { source: Track.Source.ScreenShare, screenShareEncoding: SHARE_PRESET.encoding, simulcast: false });
    s.shareStartedAt = Date.now();
    if (!live()) {
      await stopShare(s, room);
      return 'cancelled';
    }
    return pub ? 'started' : 'refused';
  } catch (e) {
    // A chooser the person closed, or a capture the browser refused, leaves the call as it was.
    for (const t of [...s.shareTracks.splice(0), ...localShareTracks(room)]) t.stop();
    if (isCancel(e)) return 'cancelled';
    return 'refused';
  }
}

/** Removes every screen-share publication left on this page, so the next start is a new track. False when one is
 *  still published after the bounded wait. */
async function unpublishOldShares(room: CallRoom): Promise<boolean> {
  const old = localShareTracks(room);
  if (old.length === 0) return true;
  for (const t of old) t.stop();
  // Bounded like stopShare (review round 4): a stalled connection must not hold the press.
  await Promise.race([
    Promise.allSettled(old.map((t) => room.localParticipant.unpublishTrack(t, false))),
    new Promise((resolve) => setTimeout(resolve, RELEASE_TIMEOUT_MS)),
  ]);
  return localShareTracks(room).length === 0;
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
    live.add(key);
    // Muted: not shown, but its first-seen time is kept, so a share that comes back (the engine pauses and resumes an
    // honest share by itself when the browser mutes the capture; or a modified page) is never taken for a newer one
    // (review round 5). This page's own share is only ever muted by the server (the engine's pause does not mark it).
    if (pub.isMuted) { mutedLocal ||= isLocal; if (!s.shareSeen.has(key)) s.shareSeen.set(key, now); continue; }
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
