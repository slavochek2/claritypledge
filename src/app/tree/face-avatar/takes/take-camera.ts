/**
 * @file take-camera.ts
 * @description The camera during a take: a larger picture if the phone keeps up, kept awake, recorded without sound.
 */
import { watchCameraRate } from '../camera-rate';
import { Cut, type Session } from './take-session';

/** Order may change after measuring on the phone. */
const MIME_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
const BIG: MediaTrackConstraints = { width: { ideal: 1280 }, height: { ideal: 960 }, frameRate: { ideal: 30 } };
const USUAL: MediaTrackConstraints = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } };
const MIN_LARGE_RATE = 24;
const SWITCH_WAIT_MS = 300;
const MEASURE_MS = 1000;
const FIRST_PICTURE_WAIT_MS = 3000;
const STOP_WAIT_MS = 5000;
const BITS_PER_SECOND = 8_000_000;

export function trackOf(video: HTMLVideoElement | null): MediaStreamTrack | undefined {
  const src = video?.srcObject;
  return src && 'getVideoTracks' in src ? src.getVideoTracks()[0] : undefined;
}

/** Cuts the take when the camera or the page goes away, keeps the screen on, and puts the usual size back however it ends. */
export function holdCamera(session: Session, track: MediaStreamTrack): void {
  session.onEnd(() => { track.applyConstraints(USUAL).catch(() => undefined); });
  const onEnded = () => session.abort('The camera stopped. Nothing was saved.');
  track.addEventListener('ended', onEnded);
  session.onEnd(() => track.removeEventListener('ended', onEnded));
  const onHidden = () => { if (document.hidden) session.abort('The page was hidden, so the take was cut. Nothing was saved.'); };
  document.addEventListener('visibilitychange', onHidden);
  session.onEnd(() => document.removeEventListener('visibilitychange', onHidden));

  // The screen lock would stop the camera. A refused lock is not a failed take.
  void Promise.resolve(navigator.wakeLock?.request('screen')).then((lock) => {
    if (!lock) return;
    session.onEnd(() => { lock.release().catch(() => undefined); });
  }, () => undefined);
}

/** How many frames the video really delivers in `ms`, counted by its own watcher. */
async function measureRate(s: Session, video: HTMLVideoElement, ms: number): Promise<number> {
  let frames = 0;
  const stop = watchCameraRate(video, (n) => { frames += n; });
  s.onEnd(stop);
  await s.until(s.sleep(ms));
  stop();
  return (frames * 1000) / ms;
}

/** When the next picture arrives. */
async function nextPicture(s: Session, video: HTMLVideoElement): Promise<number> {
  const arrived = new Promise<number>((resolve) => {
    const stop = watchCameraRate(video, (_n, now) => { stop(); resolve(now); });
    s.onEnd(stop);
  });
  const late = s.sleep(FIRST_PICTURE_WAIT_MS).then(() => { throw new Error('The camera sent no picture.'); });
  return s.until(Promise.race([arrived, late]));
}

export const widthOf = (track: MediaStreamTrack, video: HTMLVideoElement) => track.getSettings().width ?? video.videoWidth;
export const heightOf = (track: MediaStreamTrack, video: HTMLVideoElement) => track.getSettings().height ?? video.videoHeight;

/** Ask for the larger picture and keep it only if it came, came wider, and came fast enough. */
export async function tryLarger(s: Session, track: MediaStreamTrack, video: HTMLVideoElement): Promise<boolean> {
  const wasWidth = widthOf(track, video);
  let ok = false;
  try {
    await s.until(track.applyConstraints(BIG));
    ok = true;
  } catch (e) {
    if (e instanceof Cut) throw e;
  }
  if (ok) {
    await s.until(s.sleep(SWITCH_WAIT_MS));
    ok = (await measureRate(s, video, MEASURE_MS)) >= MIN_LARGE_RATE && widthOf(track, video) > wasWidth;
  }
  if (!ok) await s.until(track.applyConstraints(USUAL).catch(() => undefined));
  return ok;
}

export interface Recording {
  mime: string;
  /** The video's time 0: its first picture, on the page's clock. */
  t0: number;
  stop: () => Promise<Blob[]>;
}

/** Records the track without sound. Comes back when the recorder runs; `stop` gives the pieces of the video. */
export async function startRecording(session: Session, track: MediaStreamTrack, video: HTMLVideoElement): Promise<Recording> {
  const mime = typeof MediaRecorder === 'undefined' ? undefined : MIME_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mime) throw new Error('This browser cannot record the camera picture.');
  const recorder = new MediaRecorder(new MediaStream([track]), { mimeType: mime, videoBitsPerSecond: BITS_PER_SECOND });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
  recorder.addEventListener('error', () => session.abort('The recording failed. Nothing was saved.'));
  const started = new Promise<void>((resolve) => recorder.addEventListener('start', () => resolve(), { once: true }));
  const stopped = new Promise<void>((resolve) => recorder.addEventListener('stop', () => resolve(), { once: true }));
  session.onEnd(() => {
    recorder.ondataavailable = null;
    if (recorder.state !== 'inactive') recorder.stop();
    chunks.length = 0;
  });
  recorder.start(1000);
  // Watched from here, not from the "start" message: an S22 records at once but says so 0.2 s or more later.
  const [t0] = await session.until(Promise.all([nextPicture(session, video), started]));
  return {
    mime,
    t0,
    stop: async () => {
      const stoppedInTime = Promise.race([stopped, session.sleep(STOP_WAIT_MS).then(() => { throw new Error('The recording did not finish.'); })]);
      recorder.stop();
      await session.until(stoppedInTime);
      if (chunks.length === 0) throw new Error('The recording was empty.');
      return [...chunks];
    },
  };
}
