/**
 * @file NewMeetingDialog.tsx
 * @description P1748 §1, P1820 §1–3, P1852 D3–D4: the New meeting choice, centred over a dimmed screen as Google Meet
 * does. Create a meeting for later (create, show the joining information), Start an instant meeting (create, open its chat
 * and start its call in the same tick, so the call screen is the first thing seen and the chat is behind it), or Schedule in
 * calendar (create as "for later", then offer the calendars: the person's calendar owns the time and the guests).
 * P1947 D6: one optional name above the choices, used by all three. It is never focused on opening (a phone would raise its
 * keyboard) and never prefilled with the default name (which must not be stored).
 * Rendered once by ChatList, which the header button and the empty screen both open.
 */
import { copyOf } from '@/i18n/copy';
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useRef, useState, type RefObject } from 'react';
import { CalendarDays, Link2, Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useRoomCall } from '@/app/contexts/call-context';
import { createMeeting } from '@/app/data/meeting-service';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { useChatNavigate } from '../chat-hooks';
import { useChat } from '../chat-state';
import { chatPath } from '../chat-view-model';
import { NAME_MAX } from '../group/group-copy';
import { JoiningInfoDialog } from './JoiningInfoDialog';
import { MEETING_COPY } from './meeting-copy';

type Choice = 'later' | 'now' | 'schedule';

const CHOICES = copyOf(() => [
  { id: 'later', label: MEETING_COPY.linkForLater, Icon: Link2 },
  { id: 'now', label: MEETING_COPY.startNow, Icon: Plus },
  { id: 'schedule', label: MEETING_COPY.schedule, Icon: CalendarDays },
] as const);

const ROW = 'flex min-h-14 w-full items-center gap-4 rounded-lg px-4 text-left text-[15px] font-medium text-foreground disabled:opacity-60';

export function NewMeetingDialog({ open, onOpenChange, returnFocus }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The header button: where focus goes on close when the control that opened the dialog is gone (the empty screen's). */
  returnFocus: RefObject<HTMLElement | null>;
}) {
  useLanguage();
  const chat = useChat();
  const go = useChatNavigate();
  const call = useRoomCall();
  const [busy, setBusy] = useState<Choice | null>(null);
  const [made, setMade] = useState<{ code: string; name: string; calendars: boolean } | null>(null);
  const [name, setName] = useState('');
  const firstChoice = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  // Neither dialog has a Radix trigger, so without this closing one leaves keyboard focus nowhere.
  const opener = useRef<HTMLElement | null>(null);
  const chosen = useRef(false); // a choice was made: the next screen owns the focus, not the opener
  const rememberOpener = () => {
    const from = document.activeElement;
    opener.current = from instanceof HTMLElement && from !== document.body ? from : null;
    chosen.current = false;
  };
  const restoreFocus = () => (opener.current?.isConnected ? opener.current : returnFocus.current)?.focus();

  /** Closing forgets the name, so it can never land on a later meeting. */
  const close = () => {
    setName('');
    onOpenChange(false);
  };

  const choose = async (choice: Choice) => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(choice);
    let meeting: { conversationId: string; code: string } | null = null;
    try {
      meeting = await createMeeting(name);
    } catch {
      toast.error(MEETING_COPY.createFailed);
    }
    pressed.current = false;
    setBusy(null);
    if (!meeting) return; // the choice stays open, with the name
    chosen.current = true;
    close();
    if (choice !== 'now') {
      setMade({ code: meeting.code, name, calendars: choice === 'schedule' });
      void chat.refresh();
      return;
    }
    // The chat's route first, and the call in the same tick: the call screen minimises on any route change made while
    // it is open (CallScreen useMinimiseOnNavigation), so it must mount after the move, never before. It then covers
    // the chat from its first frame (joining), and the list refresh happens behind it.
    go(chatPath(meeting.conversationId));
    const started = call?.start(meeting.conversationId);
    await chat.refresh();
    try {
      await started;
    } catch {
      toast.error(t`Couldn't start the call. Press Call to try again.`);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !busy && (o ? onOpenChange(true) : close())}>
        <DialogContent
          className="w-[calc(100vw-2rem)] gap-2 rounded-xl p-3 sm:max-w-sm"
          data-testid="new-meeting-choice"
          onOpenAutoFocus={(e) => { rememberOpener(); e.preventDefault(); firstChoice.current?.focus(); }}
          onCloseAutoFocus={(e) => { e.preventDefault(); if (!chosen.current) restoreFocus(); }}
        >
          <DialogHeader className="px-2 pt-1 text-left">
            <DialogTitle className="text-base">{MEETING_COPY.newMeeting}</DialogTitle>
            <DialogDescription className="sr-only"><Trans>Give your meeting a name if you like, then create a meeting link for later, start a meeting now, or schedule one in your calendar.</Trans></DialogDescription>
          </DialogHeader>
          <input
            type="text"
            value={name}
            maxLength={NAME_MAX}
            disabled={busy !== null}
            enterKeyHint="done"
            onChange={(e) => setName(e.target.value)}
            // Three choices follow, so Enter picks none of them: it puts a phone's keyboard away, and focus stays in the dialog.
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus(); }}
            placeholder={MEETING_COPY.namePlaceholder}
            aria-label={MEETING_COPY.namePlaceholder}
            className="mx-4 mb-1 min-h-12 min-w-0 border-b bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-blue-700"
          />
          {CHOICES.map(({ id, label, Icon }, i) => (
            <button key={id} ref={i === 0 ? firstChoice : undefined} type="button" disabled={busy !== null} aria-busy={busy === id} onClick={() => void choose(id)} className={cn(ROW, HOVER, FOCUS_RING)}>
              {busy === id ? <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" /> : <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />}
              {label}
            </button>
          ))}
        </DialogContent>
      </Dialog>
      {made && <JoiningInfoDialog code={made.code} name={made.name} calendars={made.calendars} onClose={() => setMade(null)} onClosed={restoreFocus} />}
    </>
  );
}
