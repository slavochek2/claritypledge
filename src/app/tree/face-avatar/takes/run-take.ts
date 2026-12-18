/**
 * @file run-take.ts
 * @description One test take from the first camera request to the finished file. Ends early by throwing; whatever it
 * changed is put back by the session's teardown.
 */
import type { LoopCtx } from '../face-loop';
import type { GuidedPhase } from '../use-guided-steps';
import { deviceName, type Beeps } from './take-browser';
import { heightOf, holdCamera, nextPicture, startRecording, trackOf, tryLarger, widthOf } from './take-camera';
import { packTake, takeFileName, type Mark } from './take-file';
import type { TakeId } from './take-plan';
import type { Session } from './take-session';

export type MarkStep = (id: string, phase: GuidedPhase | 'end') => void;

interface TakeRun {
  id: TakeId;
  ctx: LoopCtx;
  video: HTMLVideoElement | null;
  session: Session;
  beeps: Beeps;
  /** Called once the video runs, with what has to be told about each prompt. */
  onRunning: (mark: MarkStep) => void;
  /** Shows the prompts; settles after the last one. */
  showPrompts: () => Promise<void>;
}

/** Writes down when each prompt was shown, on the video's own clock, and beeps at its start and end. */
function markInto(marks: Mark[], t0: number, beeps: Beeps): MarkStep {
  let draft = { id: '', read: 0, from: 0 };
  return (id, phase) => {
    const t = Math.round(performance.now() - t0);
    if (phase === 'read') draft = { id, read: t, from: t };
    else if (phase === 'hold') { draft = { ...draft, from: t }; beeps.beep(880); }
    else { marks.push({ ...draft, to: t }); beeps.beep(440); }
  };
}

export async function runTake({ id, ctx, video, session, beeps, onRunning, showPrompts }: TakeRun): Promise<{ blob: Blob; name: string }> {
  const now = performance.now();
  const before = { readings: ctx.readings.perSecond(now), frames: ctx.frames.perSecond(now), ms: ctx.lastDurationMs, camera: ctx.camera.perSecond(now) };
  ctx.paused = true;
  session.onEnd(() => { ctx.paused = false; });
  session.onEnd(beeps.close);

  const track = trackOf(video);
  if (!video || !track) throw new Error('The camera is not on.');
  holdCamera(session, track);
  const larger = await tryLarger(session, track, video);
  const device = await session.until(deviceName());
  const recording = await startRecording(session, track);
  const t0 = await nextPicture(session, video);

  const marks: Mark[] = [];
  onRunning(markInto(marks, t0, beeps));
  await session.until(showPrompts());

  const camera = { width: widthOf(track, video), height: heightOf(track, video), larger };
  const data = await recording.stop();
  session.teardown();
  return { blob: packTake({ take: id, mime: recording.mime, device, camera, before, marks }, data), name: takeFileName(id, new Date()) };
}
