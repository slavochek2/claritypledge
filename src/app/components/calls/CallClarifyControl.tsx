/**
 * @file CallClarifyControl.tsx
 * @description P1799 (founder 2026-12-10): Clarify must stay visible when the top labels shrink, so it moved from the
 * transcription label to the bottom bar. While this call transcribes and Clarify is offered, the bar's Transcribe slot
 * shows Clarify (blue, the call's action); otherwise the slot keeps what it had (Transcribe or Stop transcribing).
 */
import type { ReactNode } from 'react';
import { MessageCircleQuestion } from 'lucide-react';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { RoundButton } from './RoundButton';

const ICON = 'h-5 w-5 sm:h-6 sm:w-6';
/** Clarify needs live audio: offered while capturing or paused, as on the room's blue bar. */
const CLARIFY_PHASES = new Set(['capturing', 'paused']);

function ClarifyButton({ roomId, conversationId }: { roomId: string; conversationId: string }) {
  const { press, pending } = useClarifyRecording(roomId, conversationId);
  return (
    <RoundButton
      testId="call-clarify"
      narrow
      showLabel="sm"
      busy={pending}
      label={LISTENING_GAME_UI.clarify}
      tone="start"
      icon={<MessageCircleQuestion className={ICON} />}
      onClick={() => void press()}
    />
  );
}

export function ClarifyOrElse({ fallback }: { fallback: ReactNode }) {
  const { phase, roomId, conversationId } = useRoomCapture();
  const eligible = !!roomId && !!conversationId && CLARIFY_PHASES.has(phase);
  const available = useClarifyDraftAvailability(eligible);
  if (!eligible || available !== true || !roomId || !conversationId) return <>{fallback}</>;
  return <ClarifyButton roomId={roomId} conversationId={conversationId} />;
}
