/**
 * @file EventPageGroupChat.tsx
 * @description The event page's group chat (P1194), moved out of EventDetail: the locked reason to register, the join button, or
 * (P1542 decision 43, a hike) the quiet "Open" link once this person opened it. P1811: on a hike that arranges rides in its own
 * chat, registrants and the host also get the line that leads there, in every one of those states.
 */
import type { EventWithHost } from '@/app/types';
import { classifyGroupChat } from '../group-chat-utils';
import { openedChatLabel, useGroupChatOpened } from '../use-group-chat-opened';
import { recipeForEvent } from '../series-recipes';
import { GroupChatQuietLink } from '../prep/PrepPieces';
import { ridesInChat, RIDES_LOCKED_LINE } from '../rides/ride-offer';
import { RidesGroupLine } from '../rides/RidesGroupLine';
import { GroupChatBlock } from './GroupChatBlock';

export function EventPageGroupChat({ event, groupChatUrl, viewerId, member, hasEnded }: {
  event: EventWithHost;
  groupChatUrl: string | null;
  viewerId: string | undefined;
  /** Registered, or the host: the people whose event chat this is. */
  member: boolean;
  hasEnded: boolean;
}) {
  // P1542 round 6 (decision 43): a hike's group chat stands down once this person opened it: the quiet "Open WhatsApp
  // group" link until the event has ended, then nothing. Clarity Night's block is unchanged (smartOffers false).
  const smartChat = recipeForEvent(event).smartOffers;
  const { opened, markOpened } = useGroupChatOpened(event.id, smartChat ? groupChatUrl : null, viewerId);
  const rides = ridesInChat(event);
  const line = (withGroup: boolean, className?: string) =>
    rides && member ? <RidesGroupLine eventId={event.id} withGroup={withGroup} className={className} /> : null;

  if (smartChat && groupChatUrl && opened !== false) {
    // Opened before (or still being read: nothing until it is known, so "Join" never flashes first).
    if (opened !== true) return null;
    if (hasEnded) return <div className={rides && member ? 'mb-6' : 'hidden'}>{line(false)}</div>;
    return (
      <div className="mb-6">
        <GroupChatQuietLink url={groupChatUrl} label={openedChatLabel(classifyGroupChat(groupChatUrl).label)} onOpen={() => markOpened('event_page')} />
        {line(true, 'max-w-md')}
      </div>
    );
  }
  return (
    <div className="mb-6">
      <GroupChatBlock
        url={groupChatUrl}
        showLockedState={!!event.hasGroupChat && !member}
        lockedLine={rides ? RIDES_LOCKED_LINE : undefined}
        caption={line(true) ?? undefined}
        onOpen={smartChat ? () => markOpened('event_page') : undefined}
      />
      {!groupChatUrl && line(false)}
    </div>
  );
}
