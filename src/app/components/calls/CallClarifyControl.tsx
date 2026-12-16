/**
 * @file CallClarifyControl.tsx
 * @description P1799 (founder 2026-12-10): Clarify must stay visible when the top labels shrink, so it moved from the
 * transcription label. P1857 (D16): a desktop shows it above the tray in Transcribe's place, a phone beside the ask.
 */
import type { ReactNode } from 'react';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';

/** Clarify needs live audio: offered while capturing or paused, as on the room's blue bar. */
const CLARIFY_PHASES = new Set(['capturing', 'paused']);

interface ClarifyPress { press: () => void; pending: boolean }

function ClarifyButton({ roomId, conversationId, children }: { roomId: string; conversationId: string; children: (clarify: ClarifyPress) => ReactNode }) {
  const { press, pending } = useClarifyRecording(roomId, conversationId);
  return <>{children({ press: () => void press(), pending })}</>;
}

/** Clarify, drawn by `children`, while this call transcribes and Clarify is offered; otherwise `fallback`. `on`: this call
 *  is the one being transcribed; a recording still running in another chat would clarify that conversation. */
export function ClarifyOrElse({ on, fallback, children }: { on: boolean; fallback: ReactNode; children: (clarify: ClarifyPress) => ReactNode }) {
  const { phase, roomId, conversationId } = useRoomCapture();
  const eligible = on && !!roomId && !!conversationId && CLARIFY_PHASES.has(phase);
  const available = useClarifyDraftAvailability(eligible);
  if (!eligible || available !== true || !roomId || !conversationId) return <>{fallback}</>;
  return <ClarifyButton roomId={roomId} conversationId={conversationId}>{children}</ClarifyButton>;
}
