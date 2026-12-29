/**
 * @file RoomNotices.tsx
 * @description P1857 D72: what asks for your attention during a call, in one place: at the top, under the top bar, over an
 * open sheet on a phone and left of the side panel on a desktop. The request to you, then the host's "wants to join", then
 * what other people did, each for a few seconds and all alike (round 9, D113: call-notices.ts). Outside the layout: no
 * picture, tray or panel moves for them. Two others' round is not here: it has the line under the top bar (RoundLine.tsx,
 * D99).
 */
import { useLanguage } from '@/i18n/use-language';
import { cn } from '@/lib/utils';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import type { UseCall } from '@/lib/calls/use-call';
import { MeetingWaitingPopup } from '@/app/pages/chat/meeting/MeetingWaitingPopup';
import type { useMeetingKnock } from '@/app/pages/chat/meeting/use-waiting-popup';
import type { ScreenModel } from '../call-screen-model';
import type { RoomGame } from '../use-call-listening-wiring';
import type { RoomStep } from './room-step';
import { UNDER_TOP_BAR } from './room-style';
import { CallNoticeList } from './CallNoticeList';
import { RequestNotice } from './RequestNotice';
import { useMessageNotice, useReminderNotice, useRoomsEndingNotice } from './use-call-notice-sources';
import { useHostHoursNotice } from './use-host-hours-notice';
import { useNotNowNotice } from './use-not-now';
import { usePeopleNotices } from './use-people-notices';
import { useTranscribeNotice } from './use-transcribe-notice';

/** Never over the call's own buttons: what does not fit on a low screen scrolls. A phone's is over its sheets (z-40). */
const PLACE = {
  desktop: 'right-3 top-[calc(4rem+var(--round-line,0px))] z-30 max-h-[calc(100%-13rem)] w-80',
  phone: 'inset-x-2 z-[45] max-h-[calc(100%-9rem)] [@media(max-height:500px)]:left-auto [@media(max-height:500px)]:w-80 [@media(max-height:500px)]:overflow-y-auto',
} as const;

export function RoomNotices({ step, game, userId, knock, isDesktop, panelOpen, call, live, model, chatOpen, onChat, onThread }: {
  step: RoomStep;
  game: RoomGame;
  userId: string;
  knock: ReturnType<typeof useMeetingKnock>;
  isDesktop: boolean;
  panelOpen: boolean;
  call: Pick<UseCall, 'tiles' | 'status' | 'hostHoursLeft'> & Partial<Pick<UseCall, 'place' | 'moving'>>;
  live: CallContextValue['live'];
  model: Pick<ScreenModel, 'chat' | 'direct'>;
  /** While the chat is open, or a phone's sheet covers the call, a message that arrives is only counted. */
  chatOpen: boolean;
  onChat: () => void;
  onThread: (rootId: string) => void;
}) {
  useLanguage();
  const breakouts = useRoomCall()?.breakouts;
  useReminderNotice(game, userId);
  useNotNowNotice(game.listening.rounds, userId, game.authorNames);
  usePeopleNotices(call.tiles, call.status === 'in-call' && !model.direct && !call.moving, call.place?.room ?? null);
  useTranscribeNotice(live, call.tiles, call.status === 'in-call', breakouts);
  useRoomsEndingNotice(breakouts);
  useHostHoursNotice(call);
  useMessageNotice(model.chat, chatOpen || (!isDesktop && panelOpen));
  return (
    <div data-testid="call-notices" className={cn('pointer-events-none absolute flex flex-col items-end gap-2 [&>*]:pointer-events-auto', isDesktop ? PLACE.desktop : cn(PLACE.phone, UNDER_TOP_BAR))}>
      {step.kind === 'asked' && <RequestNotice key={step.round.id} round={step.round} game={game} userId={userId} />}
      <MeetingWaitingPopup state={knock} />
      <CallNoticeList knocking={knock.shown} onOpenChat={onChat} onOpenThread={onThread} />
    </div>
  );
}
