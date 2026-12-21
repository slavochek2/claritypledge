/**
 * @file RoomNotices.tsx
 * @description P1857 D72: what asks for your attention during a call, in one place: at the top, under the top bar, over an
 * open sheet on a phone and left of the side panel on a desktop. The request to you, then for a few seconds a role reminder
 * (round 7, D99) and the answer Not now to your own request (D81), then the host's "wants to join", then for a few seconds a
 * message that arrived. Outside the layout: no picture, tray or panel moves for them. Two others' round is not here: it has
 * the line under the top bar (RoundLine.tsx, D99).
 */
import { cn } from '@/lib/utils';
import { MeetingWaitingPopup } from '@/app/pages/chat/meeting/MeetingWaitingPopup';
import type { useMeetingKnock } from '@/app/pages/chat/meeting/use-waiting-popup';
import type { ChatSummary } from '@/app/data/chat-service';
import type { RoomGame } from '../use-call-listening-wiring';
import type { RoomStep } from './room-step';
import { UNDER_TOP_BAR } from './room-style';
import { CallChatNotice } from '../CallChatNotice';
import { NotNowNotice } from './NotNowNotice';
import { ReminderNotice } from './ReminderNotice';
import { RequestNotice } from './RequestNotice';

/** Never over the call's own buttons: what does not fit on a low screen scrolls. A phone's is over its sheets (z-40). */
const PLACE = {
  desktop: 'right-3 top-[calc(4rem+var(--round-line,0px))] z-30 max-h-[calc(100%-13rem)] w-80',
  phone: 'inset-x-2 z-[45] max-h-[calc(100%-9rem)] [@media(max-height:500px)]:left-auto [@media(max-height:500px)]:w-80 [@media(max-height:500px)]:overflow-y-auto',
} as const;

export function RoomNotices({ step, game, userId, knock, isDesktop, panelOpen, chat, chatOpen, onChat }: {
  step: RoomStep;
  game: RoomGame;
  userId: string;
  knock: ReturnType<typeof useMeetingKnock>;
  isDesktop: boolean;
  /** An open panel has the filled button (D19). */
  panelOpen: boolean;
  chat: ChatSummary | undefined;
  /** While the chat is open, or a phone's sheet covers the call, a message that arrives is only counted. */
  chatOpen: boolean;
  onChat: () => void;
}) {
  // A phone's round has its filled button in the card; a desktop's is in the panel, or above the tray, where it yields.
  const roundFilled = step.kind === 'asked' || (step.kind === 'round' && !isDesktop);
  return (
    <div data-testid="call-notices" className={cn('pointer-events-none absolute flex flex-col items-end gap-2 [&>*]:pointer-events-auto', isDesktop ? PLACE.desktop : cn(PLACE.phone, UNDER_TOP_BAR))}>
      {step.kind === 'asked' && <RequestNotice key={step.round.id} round={step.round} game={game} userId={userId} />}
      <ReminderNotice game={game} userId={userId} />
      <NotNowNotice game={game} userId={userId} />
      <MeetingWaitingPopup state={knock} quiet={panelOpen || roundFilled} />
      <CallChatNotice chat={chat} chatOpen={chatOpen || (!isDesktop && panelOpen)} onOpen={onChat} />
    </div>
  );
}
