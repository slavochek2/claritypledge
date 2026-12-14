/**
 * @file RidesGroupLine.tsx
 * @description P1811: on a hike that arranges rides in its own chat, the line under the WhatsApp link says what each place is for,
 * and its words "hike chat" open the chat. Shown also when there is no WhatsApp link to sit under (no group, or opened before):
 * an event chat reaches the Inbox only with a message written after the person joined, so this is how someone who registered
 * later finds the rides already posted.
 */
import { useContext, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { cn } from '@/lib/utils';
import { RIDES_CHAT_FAILED, RIDES_GROUP_LINE } from './ride-offer';
import { useStillHere } from './use-still-here';

/** Opens the event's chat from the shell's chat list (every chat this person can read, not only the Inbox), read again on the
 *  tap when it is not there yet (that read also creates a first-used event chat). */
function useOpenHikeChat(eventId: string) {
  const navigate = useNavigate();
  const chat = useContext(ChatContext);
  const stillHere = useStillHere();
  const opening = useRef(false);

  return async () => {
    if (opening.current) return;
    const find = (chats: { kind: string; event?: { id: string } | null; conversationId: string }[] | null | undefined) =>
      chats?.find((c) => c.kind === 'event' && c.event?.id === eventId)?.conversationId;
    const known = find(chat?.chats);
    if (known) return navigate(chatPath(known));
    const here = stillHere();
    opening.current = true;
    const read = async () => (await chat?.refresh().catch(() => null)) ?? null;
    // null also means a newer read overtook this one, so it is read once more before it counts as failed.
    const found = find((await read()) ?? (await read()));
    opening.current = false;
    if (!here()) return;
    if (found) navigate(chatPath(found));
    else toast.error(RIDES_CHAT_FAILED);
  };
}

export function RidesGroupLine({ eventId, withGroup, className }: {
  eventId: string;
  /** A WhatsApp link is on screen: say what it is for too. Otherwise only where rides are. */
  withGroup: boolean;
  className?: string;
}) {
  const open = useOpenHikeChat(eventId);
  return (
    <p className={cn('text-xs text-muted-foreground', className)} data-testid="rides-group-line">
      {withGroup ? RIDES_GROUP_LINE.before : RIDES_GROUP_LINE.beforeAlone}
      {/* The tap area is 40px high without making the line taller. */}
      <button
        type="button"
        onClick={() => void open()}
        className="relative whitespace-nowrap font-medium text-foreground underline underline-offset-4 after:absolute after:-inset-x-2 after:-inset-y-3 after:content-[''] hover:text-muted-foreground"
        data-testid="open-hike-chat"
      >
        {RIDES_GROUP_LINE.link}
      </button>
      {RIDES_GROUP_LINE.after}
    </p>
  );
}
