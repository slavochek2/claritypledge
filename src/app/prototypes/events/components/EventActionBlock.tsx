/**
 * @file EventActionBlock.tsx
 * @description P1811: what a member of an event does next, on the event page:
 * a two-column row of "Add to calendar" and "Event chat" (every event has an event chat), and under it, when the event has a
 * WhatsApp/Telegram/... group, one small text link with the brand mark. Buttons are the blue-bordered outline, 40px high.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { MessagesSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { classifyGroupChat } from '../group-chat-utils';
import { safeLinkHref } from '../location-utils';
import { ChatGlyph } from '../prep/PrepPieces';
import { EVENT_CHAT_LABEL } from '../rides/ride-offer';
import { useOpenEventChat } from '../rides/use-open-event-chat';
import { AddToCalendarMenu, type CalendarEventData } from './AddToCalendarMenu';

/** "WhatsApp group: last-minute news on the day", the provider named the way its own link is labelled. */
export function groupLinkLabel(url: string): string {
  const { name } = classifyGroupChat(url);
  const chatName = name.charAt(0).toUpperCase() + name.slice(1);
  return t`${chatName}: last-minute news on the day`;
}

export function EventActionBlock({ eventId, calendar, groupChatUrl, onOpenGroup, className }: {
  eventId: string;
  /** Null once the event is over, cancelled, or while the start is not known: the row is then the chat alone. */
  calendar: CalendarEventData | null;
  groupChatUrl: string | null;
  onOpenGroup?: () => void;
  className?: string;
}) {
  useLanguage();
  const openChat = useOpenEventChat(eventId);
  const href = groupChatUrl ? safeLinkHref(groupChatUrl) : undefined;
  return (
    <div className={`flex flex-col items-center ${className ?? ''}`} data-testid="event-action-block">
      <div className={`grid w-full gap-2 [&>*]:min-w-0 [&_button]:h-auto [&_button]:min-h-10 [&_button]:whitespace-normal [&_button]:px-2 [&_button]:text-sm ${calendar ? 'grid-cols-2' : 'grid-cols-1'}`} data-testid="event-action-row">
        {calendar && <AddToCalendarMenu event={calendar} />}
        <Button variant="outline" className="min-h-10 w-full gap-2 text-sm" onClick={() => void openChat()} data-testid="open-event-chat">
          <MessagesSquare className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {EVENT_CHAT_LABEL}
        </Button>
      </div>
      {groupChatUrl && href && (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={onOpenGroup}
          data-testid="group-chat-link"
          className="mt-1 inline-flex min-h-10 items-center gap-1.5 text-xs font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
        >
          <ChatGlyph url={groupChatUrl} />
          {groupLinkLabel(groupChatUrl)}
        </a>
      )}
    </div>
  );
}
