/**
 * @file capture-status.ts
 * @description P1388: the recorder's status copy and the one rule that picks the line — kept
 * out of capture-controls.tsx so that file exports components only (fast refresh).
 */
import { copyOf, follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { useRoomCapture } from '@/app/contexts/room-capture-context';

export let STOP_TRANSCRIBING = follow(() => t`Stop transcribing`, (words) => { STOP_TRANSCRIBING = words; });

/** [FOUNDER DECISION: copy — PROPOSED] status lines. */
export const STATUS = copyOf(() => ({
  running: t`● Transcribing for AI insights`,
  stalled: t`● Live text has stalled — your words are still being recorded.`,
  paused: t`Paused — not recording`,
  autoPaused: t`Paused while a live session or recording is on`,
  silent: t`No sound is reaching the recording — check the mic`,
  micLost: t`Microphone disconnected — nothing is being recorded`,
  micSwitched: t`Microphone changed — still recording`,
  stopping: t`Stopped — saving the last few seconds…`,
  notRecording: t`Not recording — the recorder could not start. Tap Reconnect to try again`,
  notReaching: t`Your audio isn't reaching us`,
  /** P1802 (founder): muted in the call. Just "Muted": muted already means not transcribed, which is what P1802 makes true. */
  muted: t`Muted`,
} as const));

/** A failed upload of a few seconds is not a state a person can act on, so it is not shown (the context still tracks it).
 *  Uploads failing for longer (audioStuck, INBOX-338) are shown: the audio is not reaching us. notReaching makes no
 *  "still trying" promise, because chunks refused for good are not retried (founder decision on the copy).
 *  Short words for the short bar — each state named, never a vague "check mic" for a state
 *  that is not about the mic (adversarial review 2). */
export const SHORT = copyOf(() => ({
  running: t`Transcribing`, observing: t`Recording in another tab`, stopping: t`Stopping…`, micLost: t`Mic lost`,
  paused: t`Paused`, autoPaused: t`Paused`, micSwitched: t`Mic changed`, silent: t`No sound`, stalled: t`Live text stalled`,
  notRecording: t`Not recording`, notReaching: t`Audio not reaching us`, muted: t`Muted`,
} as const));

export type CaptureStatusKind = keyof typeof SHORT;

export function useCaptureStatus(): { text: string; warn: boolean; kind: CaptureStatusKind } {
  const { phase, manualPaused, inputSilent, micLost, micSwitched, stopping, tapDown, audioStuck, pausedForMute } = useRoomCapture();
  if (stopping) return { text: STATUS.stopping, warn: false, kind: 'stopping' };
  if (micLost) return { text: STATUS.micLost, warn: true, kind: 'micLost' };
  if (tapDown) return { text: STATUS.notRecording, warn: true, kind: 'notRecording' };
  // P1802: muted in the call says so first, the tab that records included; after unmute a manual pause still says Paused.
  if (pausedForMute) return { text: STATUS.muted, warn: false, kind: 'muted' };
  if (phase === 'paused' && manualPaused) return { text: STATUS.paused, warn: false, kind: 'paused' };
  // Paused by the app (an explain-back, a /live session) — never claim to be transcribing.
  if (phase === 'paused') return { text: STATUS.autoPaused, warn: false, kind: 'autoPaused' };
  if (phase === 'observing') return { text: STATUS.running, warn: false, kind: 'observing' };
  if (micSwitched) return { text: STATUS.micSwitched, warn: false, kind: 'micSwitched' };
  if (inputSilent) return { text: STATUS.silent, warn: true, kind: 'silent' };
  // after "No sound" (the person can act on that one) and ahead of a stalled live line (no audio reaches us, so that is why)
  if (audioStuck) return { text: STATUS.notReaching, warn: true, kind: 'notReaching' };
  if (phase === 'stalled') return { text: STATUS.stalled, warn: true, kind: 'stalled' };
  return { text: STATUS.running, warn: false, kind: 'running' };
}
