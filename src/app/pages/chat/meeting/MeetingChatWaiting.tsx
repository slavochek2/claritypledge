/**
 * @file MeetingChatWaiting.tsx
 * @description P1748: the host's waiting bar at the top of a meeting chat's pane; nothing for any other kind of
 * chat or for an embedded pane.
 */
import { MeetingWaitingBar } from './MeetingWaitingBar';

export function MeetingChatWaiting({ kind, embedded, conversationId }: { kind: string; embedded: boolean; conversationId: string }) {
  if (embedded || kind !== 'circle') return null;
  return <MeetingWaitingBar key={conversationId} conversationId={conversationId} />;
}
