/**
 * @file CallClarifyControl.tsx
 * @description P1799 (founder 2026-12-10): Clarify must stay visible when the top labels shrink, so it moved from the
 * transcription label. P1857 (D16): a desktop shows it above the tray in Transcribe's place, a phone beside the ask.
 */
import { useLanguage } from '@/i18n/use-language';
import type { ReactNode } from 'react';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';

/** Clarify needs live audio: offered while capturing or paused, as on the room's blue bar. */
const CLARIFY_PHASES = new Set(['capturing', 'paused']);

interface ClarifyPress { press: () => void; pending: boolean }

/** Clarify, drawn by `children`, while this call transcribes and Clarify is offered; otherwise `fallback`. `on`: this call
 *  is the one being transcribed; a recording still running in another chat would clarify that conversation. Both are drawn
 *  in one place: what they share (the round, a number not sent yet) stays when the transcription starts or stops.
 *  `onNoWords`: a press before the first words opens Your Mirror, which says it is listening (P1857 D114). */
export function ClarifyOrElse({ on, fallback, onNoWords, children }: { on: boolean; fallback: ReactNode; onNoWords?: () => void; children: (clarify: ClarifyPress) => ReactNode }) {
  useLanguage();
  const { phase, roomId, conversationId } = useRoomCapture();
  const eligible = on && !!roomId && !!conversationId && CLARIFY_PHASES.has(phase);
  const available = useClarifyDraftAvailability(eligible);
  const { press, pending } = useClarifyRecording(roomId, conversationId, onNoWords);
  return <>{eligible && available === true ? children({ press, pending }) : fallback}</>;
}
