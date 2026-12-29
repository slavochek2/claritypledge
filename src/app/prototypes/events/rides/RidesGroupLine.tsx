/**
 * @file RidesGroupLine.tsx
 * @description P1811: on a hike that arranges rides in its own chat, the line under the WhatsApp link says what each place is for,
 * and its words "event chat" open the chat. Shown also when there is no WhatsApp link to sit under (no group, or opened before):
 * an event chat reaches the Inbox only with a message written after the person joined, so this is how someone who registered
 * later finds the rides already posted.
 */
import { useLanguage } from '@/i18n/use-language';
import { cn } from '@/lib/utils';
import { RIDES_GROUP_LINE } from './ride-offer';
import { useOpenEventChat } from './use-open-event-chat';

export function RidesGroupLine({ eventId, withGroup, className }: {
  eventId: string;
  /** A WhatsApp link is on screen: say what it is for too. Otherwise only where rides are. */
  withGroup: boolean;
  className?: string;
}) {
  useLanguage();
  const open = useOpenEventChat(eventId);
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
