/**
 * @file CallTranscribePill.tsx
 * @description P1725 (2026-12-02 redesign): dark compact Transcribe pill rendered at the top
 * of an expanded event CallScreen ONLY while transcription is active.
 * Contains recording dot + primary solid-blue Clarify button + compact Open room button
 * (no duplicate Stop — Stop lives in CallControls; no Pause).
 */
import { ArrowRight } from 'lucide-react';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useClarifyDraftAvailability } from '@/app/pages/chat/use-clarify-availability';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';
import { MirrorMark } from '@/app/pages/chat/chat-kit';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

const CLARIFY_PHASES = new Set(['capturing', 'paused']);

function PillClarifyPress({ roomId, conversationId }: { roomId: string; conversationId: string }) {
  const { press, pending } = useClarifyRecording(roomId, conversationId);
  return (
    <button
      type="button"
      onClick={press}
      disabled={pending}
      data-testid="call-transcribe-clarify"
      className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full bg-blue-600 px-3 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
    >
      <MirrorMark size="xs" />
      <span>{LISTENING_GAME_UI.clarify}</span>
    </button>
  );
}

function PillClarifySlot() {
  const { phase, roomId, conversationId } = useRoomCapture();
  const eligible = !!roomId && !!conversationId && CLARIFY_PHASES.has(phase);
  const available = useClarifyDraftAvailability(eligible);
  if (!eligible || available !== true) return null;
  return <PillClarifyPress roomId={roomId} conversationId={conversationId} />;
}

export function CallTranscribePill({ onOpenRoom }: { onOpenRoom: () => void }) {
  const { open, stopping } = useRoomCapture();
  const handleOpenRoom = () => {
    onOpenRoom();
    open();
  };
  return (
    <div
      role="status"
      data-testid="call-transcribe-pill"
      className="pointer-events-auto inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-full border border-white/15 bg-neutral-800/95 px-2.5 py-1 text-xs text-white shadow-lg backdrop-blur"
    >
      <span className="inline-flex shrink-0 items-center gap-1.5 pl-1">
        <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-red-500" />
        <span className="hidden font-medium text-white/90 sm:inline">{LISTENING_GAME_UI.transcribing}</span>
      </span>
      <PillClarifySlot />
      <button
        type="button"
        disabled={stopping}
        onClick={handleOpenRoom}
        aria-label={LISTENING_GAME_UI.openTranscriptRoom}
        title={LISTENING_GAME_UI.openTranscriptRoom}
        data-testid="call-transcribe-open-room"
        className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center gap-1 rounded-full bg-white/10 px-2.5 text-xs font-medium text-white/90 transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
      >
        <span className="hidden sm:inline">{LISTENING_GAME_UI.openTranscriptRoom}</span>
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}
