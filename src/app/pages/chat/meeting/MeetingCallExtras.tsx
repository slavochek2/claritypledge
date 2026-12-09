/**
 * @file MeetingCallExtras.tsx
 * @description P1748 §3/§8: what a meeting's call screen adds above its controls: the host's waiting list and the
 * "Your meeting's ready" card. Mounted in the call screen's notices slot, which sits above the controls and below the stage.
 */
import { MeetingReadyCard } from './MeetingReadyCard';
import { MeetingWaitingBar } from './MeetingWaitingBar';

export function MeetingCallExtras({ conversationId, chat, active = true }: { conversationId: string | null; chat: { kind: string } | null | undefined; active?: boolean }) {
  if (!active || !conversationId || chat?.kind !== 'circle') return null;
  return (
    <div className="flex flex-col gap-1">
      <MeetingWaitingBar key={conversationId} conversationId={conversationId} className="mx-auto w-full max-w-md rounded-xl border-b-0" />
      <MeetingReadyCard conversationId={conversationId} />
    </div>
  );
}
