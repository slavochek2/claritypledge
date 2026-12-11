/**
 * @file recorder-format.ts
 * @description P1799 Solution §3 and §4: which container and codecs a device records in, at what bitrates, and how often a
 * recorder hands over a segment.
 *
 * Picture-and-sound: the first the browser offers of WebM VP9, WebM VP8 (Firefox), each with Opus, then MP4 (H.264 with
 * AAC; Safari). MP4 comes last on purpose: Chromium's MP4 recorder ignored the 10 s slice (2026-12-08), so MP4 is never
 * offered where WebM is available. The sound recorder writes sound only (Opus, or AAC where only MP4 exists).
 */

/** Each recorder hands over a segment this often. */
export const SEGMENT_MS = 10_000;
/** Safari (MP4 only) may need its spans cut on a timer if its slices or a missing middle segment fail (§4). */
export const SAFARI_SPAN_CUT_MS = 10 * 60 * 1000;

export const VIDEO_BITRATE_1080 = 4_000_000;
export const VIDEO_BITRATE_720 = 2_500_000;
export const AUDIO_BITRATE = 128_000;

export const VIDEO_MIME_ORDER = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/mp4;codecs=avc1,mp4a',
  'video/mp4',
] as const;

export const AUDIO_MIME_ORDER = [
  'audio/webm;codecs=opus',
  'audio/mp4;codecs=mp4a',
  'audio/mp4',
] as const;

export type Supports = (mime: string) => boolean;

function browserSupports(): Supports {
  return (mime) => typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
    && MediaRecorder.isTypeSupported(mime);
}

export interface RecorderFormat {
  /** The picture-and-sound recorder's type. */
  video: string;
  /** The sound recorder's type. */
  audio: string;
  /** The container both write: the combine job and the object names use it. */
  container: 'webm' | 'mp4';
}

/** The formats this browser records in, or null when it cannot record both a picture-and-sound and a sound-only file. */
export function pickRecorderFormat(supports: Supports = browserSupports()): RecorderFormat | null {
  const video = VIDEO_MIME_ORDER.find(supports);
  if (!video) return null;
  const container = video.startsWith('video/webm') ? 'webm' : 'mp4';
  // The sound file uses the same container family as the picture, so one combine path reads both per device.
  const audio = AUDIO_MIME_ORDER.find((m) => m.startsWith(`audio/${container}`) && supports(m));
  if (!audio) return null;
  return { video, audio, container };
}

/** Picture bitrate for a capture height: 1080p at 4 Mbit/s, anything smaller at 2.5 Mbit/s. */
export function videoBitrateFor(height: number): number {
  return height >= 1080 ? VIDEO_BITRATE_1080 : VIDEO_BITRATE_720;
}

/**
 * A copy of a track, or null when the browser will not make one (review r2, GLM 4: as call-mic.ts guards its own copies, so
 * an unexpected throw lands in the controller's "could not record" path instead of a recording state with nothing behind it).
 */
export function copyOf(track: MediaStreamTrack | null): MediaStreamTrack | null {
  try {
    return track ? track.clone() : null;
  } catch {
    return null;
  }
}
