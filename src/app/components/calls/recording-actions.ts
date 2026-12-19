/**
 * @file recording-actions.ts
 * @description P1799: what the recording controls do, apart from how they look (a .tsx exports components only).
 * - startBoth / stopBoth: recording and transcription are separate but paired (founder 2026-12-08).
 * - recordingNote: what the "Recording" label adds on a device that records nothing, or whose segments may not survive.
 * - recordingShown: the label is on screen (a live recording, or this device's 3 s countdown).
 */
import type { CallRecording } from '@/app/contexts/use-call-recording';
import { RECORDING_COPY } from './recording-copy';
import type { TranscribeAction } from './CallControls';

/** Starts the recording, and transcription too when asked and not already running (spec: "Also transcribe"). True once started. */
export async function startBoth(recording: CallRecording, transcribe: TranscribeAction | null, alsoTranscribe: boolean): Promise<boolean> {
  const r = await recording.start();
  if (r.ok && alsoTranscribe && transcribe && !transcribe.on && !transcribe.starting && !transcribe.held) transcribe.start();
  return r.ok;
}

/** Stops the recording for everyone, and transcription only when asked (stopping transcription never stops the recording). */
export async function stopBoth(recording: CallRecording, transcribe: TranscribeAction | null, alsoStop: boolean): Promise<boolean> {
  const told = await recording.stop().then((r) => r !== false, () => false);
  if (alsoStop && transcribe?.on) await Promise.resolve(transcribe.stop()).catch(() => undefined);
  return told;
}

export function recordingNote(recording: CallRecording): string | null {
  const mine = recording.snapshot.mine;
  if (mine.kind === 'recording' && recording.mayNotSurvive) return RECORDING_COPY.mayNotSurvive;
  if (mine.kind !== 'cannot') return null;
  return mine.reason === 'phone' ? RECORDING_COPY.phoneNotRecorded : RECORDING_COPY.notRecordedHere;
}

export function recordingShown(recording: CallRecording | undefined): boolean {
  if (!recording) return false;
  return recording.snapshot.live !== null || recording.snapshot.mine.kind === 'countdown';
}

/** The label has something to say beyond "Recording", so it keeps its full size (spec 2026-12-10). */
export function recordingNeedsFull(recording: CallRecording | undefined): boolean {
  if (!recording || !recordingShown(recording)) return false;
  return recording.snapshot.mine.kind === 'countdown' || recordingNote(recording) !== null;
}
