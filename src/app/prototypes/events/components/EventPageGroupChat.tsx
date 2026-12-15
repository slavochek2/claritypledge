/**
 * @file EventPageGroupChat.tsx
 * @description The event page's chat area (P1194, P1811): a member (registered, or the host) gets the action block (Add to
 * calendar + Event chat, and the WhatsApp/Telegram group as a small link under it); everyone else gets the locked reason to register.
 */
import type { EventWithHost } from '@/app/types';
import { useGroupChatOpened } from '../use-group-chat-opened';
import { recipeForEvent } from '../series-recipes';
import { ridesOn, RIDES_LOCKED_LINE } from '../rides/ride-offer';
import { EventActionBlock } from './EventActionBlock';
import type { CalendarEventData } from './AddToCalendarMenu';
import { GroupChatBlock } from './GroupChatBlock';

export function EventPageGroupChat({ event, groupChatUrl, viewerId, member, calendar }: {
  event: EventWithHost;
  groupChatUrl: string | null;
  viewerId: string | undefined;
  /** Registered, or the host: the people whose event chat this is. */
  member: boolean;
  /** The calendar entry while the event can still be added (not over, not cancelled, start known); null otherwise. */
  calendar: CalendarEventData | null;
}) {
  // P1542 round 6 (decision 43): a hike records that the group link was opened (the offers elsewhere stand down).
  const smartChat = recipeForEvent(event).smartOffers;
  const { markOpened } = useGroupChatOpened(event.id, smartChat ? groupChatUrl : null, viewerId);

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
      <GroupChatBlock url={null} showLockedState={!!event.hasGroupChat} lockedLine={ridesOn(event) ? RIDES_LOCKED_LINE : undefined} />
    </div>
  );
}
