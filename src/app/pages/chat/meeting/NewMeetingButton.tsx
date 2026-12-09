/**
 * @file NewMeetingButton.tsx
 * @description P1748 §1, P1820 §1–3: the camera-plus button in the Chats header, between My code and +. Opens a
 * centred choice over a dimmed screen, as Google Meet does: Create a meeting for later (create, show the joining
 * information, nothing else) or Start an instant meeting (create, open its chat and start its call in the same tick,
 * so the call screen is the first thing seen and the chat is behind it).
 */
import { useRef, useState } from 'react';
import { Link2, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { SECONDARY_PILL_COLOURS } from '@/app/components/canvas/canvas-pill-styles';
import { useRoomCall } from '@/app/contexts/call-context';
import { createMeeting } from '@/app/data/meeting-service';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { useChatNavigate } from '../chat-hooks';
import { useChat } from '../chat-state';
import { chatPath } from '../chat-view-model';
import { JoiningInfoDialog } from './JoiningInfoDialog';
import { VideoPlusIcon } from './meeting-icons';
import { MEETING_COPY } from './meeting-copy';

type Choice = 'now' | 'later';

const ROW = 'flex min-h-14 w-full items-center gap-4 rounded-lg px-4 text-left text-[15px] font-medium text-foreground disabled:opacity-60';

/** Must sit inside a TooltipProvider (the header's). */
export function NewMeetingButton() {
  const chat = useChat();
  const go = useChatNavigate();
  const call = useRoomCall();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Choice | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const pressed = useRef(false);

  const choose = async (choice: Choice) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(choice);
    let made: { conversationId: string; code: string } | null = null;
    try {
      made = await createMeeting();
    } catch {
      toast.error(MEETING_COPY.createFailed);
    }
    pressed.current = false;
    setBusy(null);
    if (!made) return; // the choice stays open
    setOpen(false);
    if (choice === 'later') {
      setLink(made.code);
      void chat.refresh();
      return;
    }
    // The chat's route first, and the call in the same tick: the call screen minimises on any route change made while
    // it is open (CallScreen useMinimiseOnNavigation), so it must mount after the move, never before. It then covers
    // the chat from its first frame (joining), and the list refresh happens behind it.
    go(chatPath(made.conversationId));
    const started = call?.start(made.conversationId);
    await chat.refresh();
    try {
      await started;
    } catch {
      toast.error("Couldn't start the call. Press Call to try again.");
    }
  };

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label={MEETING_COPY.newMeeting} aria-haspopup="dialog" onClick={() => setOpen(true)} className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full border', SECONDARY_PILL_COLOURS, FOCUS_RING)}>
            <VideoPlusIcon className="h-5 w-5" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{MEETING_COPY.newMeeting}</TooltipContent>
      </Tooltip>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent className="w-[calc(100vw-2rem)] gap-2 rounded-xl p-3 sm:max-w-sm" data-testid="new-meeting-choice">
          <DialogHeader className="px-2 pt-1 text-left">
            <DialogTitle className="text-base">{MEETING_COPY.newMeeting}</DialogTitle>
            <DialogDescription className="sr-only">Start a meeting now or create its link for later.</DialogDescription>
          </DialogHeader>
          <button type="button" disabled={busy !== null} aria-busy={busy === 'later'} onClick={() => void choose('later')} className={cn(ROW, HOVER, FOCUS_RING)}>
            {busy === 'later' ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" /> : <Link2 className="h-5 w-5 shrink-0" aria-hidden="true" />}
            {MEETING_COPY.linkForLater}
          </button>
          <button type="button" disabled={busy !== null} aria-busy={busy === 'now'} onClick={() => void choose('now')} className={cn(ROW, HOVER, FOCUS_RING)}>
            {busy === 'now' ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" /> : <Plus className="h-5 w-5 shrink-0" aria-hidden="true" />}
            {MEETING_COPY.startNow}
          </button>
        </DialogContent>
      </Dialog>
      {link && <JoiningInfoDialog code={link} onClose={() => setLink(null)} />}
    </>
  );
}
