/**
 * @file ClarifyMeetingChat.tsx
 * @description P1857 round 7, D98: "Open meeting chat", the filled one, right-most in the row after a publish in a call.
 */
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ASK_YIELDS_LIGHT } from '@/app/components/calls/room/room-style';
import { OPEN_MEETING_CHAT } from './clarify-copy';

/** D19: while a question stands over the call (the host's meeting card, a request to you) it gives up its fill, as Send and Submit do. */
export function OpenMeetingChat({ onOpen }: { onOpen: () => void }) {
  return <Button type="button" data-testid="clarify-open-meeting-chat" className={cn('h-11 min-h-11', ASK_YIELDS_LIGHT)} onClick={onOpen}>{OPEN_MEETING_CHAT}</Button>;
}
