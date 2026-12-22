/**
 * @file ClarifyMeetingChat.tsx
 * @description P1857 round 7, D98: "Open meeting chat", the filled one, right-most in the row after a publish in a call.
 */
import { Button } from '@/components/ui/button';
import { OPEN_MEETING_CHAT } from './clarify-copy';

export function OpenMeetingChat({ onOpen }: { onOpen: () => void }) {
  return <Button type="button" data-testid="clarify-open-meeting-chat" className="h-11 min-h-11" onClick={onOpen}>{OPEN_MEETING_CHAT}</Button>;
}
