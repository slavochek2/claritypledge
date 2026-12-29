/**
 * @file EventPageGroupChat.tsx
 * @description The event page's chat area (P1194, P1811): on a ride hike a member (registered, or the host) gets the action block (Add to
 * calendar + Event chat, and the WhatsApp/Telegram group as a small link under it); everyone else gets the locked reason to register.
 */
import { useLanguage } from '@/i18n/use-language';
import type { EventWithHost } from '@/app/types';
import { useGroupChatOpened } from '../use-group-chat-opened';
import { classifyGroupChat } from '../group-chat-utils';
import { GroupChatQuietLink } from '../prep/PrepPieces';
import { recipeForEvent } from '../series-recipes';
import { ridesOn, RIDES_LOCKED_LINE } from '../rides/ride-offer';
import { EventActionBlock } from './EventActionBlock';
import type { CalendarEventData } from './AddToCalendarMenu';
import { GroupChatBlock } from './GroupChatBlock';

export function EventPageGroupChat({ event, groupChatUrl, viewerId, member, calendar, hasEnded = false }: {
  /** The event is over: a hike's quiet "Open WhatsApp group" link is gone with it. */
  hasEnded?: boolean;
  event: EventWithHost;
  groupChatUrl: string | null;
  viewerId: string | undefined;
  /** Registered, or the host: the people whose event chat this is. */
  member: boolean;
  /** The calendar entry while the event can still be added (not over, not cancelled, start known); null otherwise. */
  calendar: CalendarEventData | null;
}) {
  useLanguage();
  // P1542 round 6 (decision 43): a hike records that the group link was opened (the offers elsewhere stand down).
  const smartChat = recipeForEvent(event).smartOffers;
  const chatOpen = useGroupChatOpened(event.id, smartChat ? groupChatUrl : null, viewerId);

  const { markOpened } = chatOpen;
  if (!ridesOn(event)) {
    // Every other event renders exactly as before P1811: no action block, no Event chat.
    if (smartChat && groupChatUrl && chatOpen.opened !== false) {
      return chatOpen.opened === true && !hasEnded ? (
        <div className="mb-6">
          <GroupChatQuietLink url={groupChatUrl} label={classifyGroupChat(groupChatUrl).openLabel} onOpen={() => markOpened('event_page')} />
        </div>
      ) : null;
    }
    return (
      <div className="mb-6">
        <GroupChatBlock url={groupChatUrl} showLockedState={!!event.hasGroupChat && !member} onOpen={smartChat ? () => markOpened('event_page') : undefined} />
      </div>
    );
  }
  if (member) {
    return (
      <EventActionBlock
        className="mb-6"
        eventId={event.id}
        calendar={calendar}
        groupChatUrl={groupChatUrl}
        onOpenGroup={smartChat ? () => markOpened('event_page') : undefined}
      />
    );
  }
  return (
    <div className="mb-6">
      <GroupChatBlock url={null} showLockedState={!!event.hasGroupChat} lockedLine={RIDES_LOCKED_LINE} />
    </div>
  );
}
