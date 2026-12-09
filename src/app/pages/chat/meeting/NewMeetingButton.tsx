/**
 * @file NewMeetingButton.tsx
 * @description P1748 §1: the camera button in the Chats header, between My code and +. Opens a menu: Start a meeting now
 * (create, open the chat, join its call, show the ready card) or Get a link for later (create, show the link, no call).
 */
import { useState } from 'react';
import { Video } from 'lucide-react';
import { toast } from 'sonner';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SECONDARY_PILL_COLOURS } from '@/app/components/canvas/canvas-pill-styles';
import { useRoomCall } from '@/app/contexts/call-context';
import { createMeeting } from '@/app/data/meeting-service';
import { cn } from '@/lib/utils';
import { FOCUS_RING } from '../chat-kit';
import { useChatNavigate } from '../chat-hooks';
import { useChat } from '../chat-state';
import { chatPath } from '../chat-view-model';
import { MeetingLinkDialog } from './MeetingLinkDialog';
import { MEETING_COPY } from './meeting-copy';
import { markMeetingReady } from './meeting-ready-store';

/** Must sit inside a TooltipProvider (the header's). */
export function NewMeetingButton() {
  const chat = useChat();
  const go = useChatNavigate();
  const call = useRoomCall();
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ conversationId: string; code: string } | null>(null);

  const create = async () => {
    if (busy) return null;
    setBusy(true);
    try {
      const made = await createMeeting();
      await chat.refresh();
      return made;
    } catch {
      toast.error(MEETING_COPY.createFailed);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const startNow = async () => {
    const made = await create();
    if (!made) return;
    go(chatPath(made.conversationId));
    try {
      await call?.start(made.conversationId);
      markMeetingReady(made.conversationId);
    } catch {
      toast.error("Couldn't start the call. Open the meeting and press Call.");
    }
  };

  const forLater = async () => {
    const made = await create();
    if (made) setLink(made);
  };

  return (
    <>
      <DropdownMenu modal={false}>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label={MEETING_COPY.newMeeting} aria-busy={busy} disabled={busy} className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full border', SECONDARY_PILL_COLOURS, FOCUS_RING)}>
                <Video className="h-5 w-5" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{MEETING_COPY.newMeeting}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem className="min-h-10" onSelect={() => void startNow()}>{MEETING_COPY.startNow}</DropdownMenuItem>
          <DropdownMenuItem className="min-h-10" onSelect={() => void forLater()}>{MEETING_COPY.linkForLater}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {link && <MeetingLinkDialog conversationId={link.conversationId} code={link.code} isHost onClose={() => setLink(null)} />}
    </>
  );
}
