/**
 * @file MeetingCallExtras.tsx
 * @description P1748 §3/§8, P1820 §4/§5, P1825 §3: what a meeting's call screen adds. Above the controls: the host's
 * "wants to join" popup and the "Your meeting's ready" card. In the People panel: Add people, for the host. Each renders
 * nothing for any other call, and nothing for a member who is not the host.
 */
import { useEffect, useRef, useState } from 'react';
import { Info, UserPlus } from 'lucide-react';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import { Button } from '@/components/ui/button';
import { AddPeopleDialog } from './AddPeopleDialog';
import { MeetingReadyCard } from './MeetingReadyCard';
import { MeetingWaitingPopup } from './MeetingWaitingPopup';
import { MEETING_COPY } from './meeting-copy';
import { useWaitingPopup } from './use-waiting-popup';
import { resetMeetingReady, showMeetingReady, useMeetingReady } from './meeting-ready-store';
import { useMeetingInfo } from './use-meeting-info';

type ChatKind = { kind: string } | null | undefined;

/** P1820 §4: once the call is over (not just minimised), the next call in this meeting shows the card again. */
function useForgetClosedCardWhenCallEnds(conversationId: string | null) {
  const room = useRoomCall();
  const status = room?.call.status;
  const live = status !== undefined && callBusy(status) && status !== 'leaving';
  const liveNow = useRef(live);
  liveNow.current = live;
  useEffect(() => {
    if (conversationId && !live) resetMeetingReady(conversationId);
  }, [conversationId, live]);
  useEffect(() => () => {
    if (conversationId && !liveNow.current) resetMeetingReady(conversationId);
  }, [conversationId]);
}

/** `peopleOpen`: the People panel is open (P1825: then no popup and no chime; the host sees the list there). */
export function MeetingCallExtras({ conversationId, chat, active = true, peopleOpen = false }: { conversationId: string | null; chat: ChatKind; active?: boolean; peopleOpen?: boolean }) {
  const meeting = chat?.kind === 'circle' ? conversationId : null;
  useForgetClosedCardWhenCallEnds(meeting);
  const popup = useWaitingPopup(active ? meeting : null, peopleOpen);
  if (!active || !conversationId || chat?.kind !== 'circle') return null;
  // P1825 §3: the waiting list is the chip, the popup and the People panel now; the bar stays in the meeting's chat.
  // P1845: on a short phone these cards give way and scroll, so the plan notice and the call buttons below stay whole.
  return (
    <div className="flex min-h-0 flex-col gap-1 overflow-y-auto">
      <MeetingWaitingPopup state={popup} />
      <MeetingReadyCard conversationId={conversationId} hideOnPhone={popup.shown} />
    </div>
  );
}

/** P1820 §5: "Add people" at the top of the call's People panel, for the meeting's host only. */
export function MeetingPeopleAction({ conversationId, chat }: { conversationId: string | null; chat: ChatKind }) {
  const meeting = chat?.kind === 'circle' ? conversationId : null;
  const { info } = useMeetingInfo(meeting);
  const [adding, setAdding] = useState(false);
  if (!meeting || !info?.isHost) return null;
  return (
    <div className="shrink-0 border-b p-2">
      <Button type="button" variant="outline" onClick={() => setAdding(true)} className="min-h-11 w-full justify-start gap-3">
        <UserPlus aria-hidden="true" />
        {MEETING_COPY.addPeople}
      </Button>
      {adding && <AddPeopleDialog conversationId={meeting} onClose={() => setAdding(false)} />}
    </div>
  );
}

/** The call's title. In a meeting, for its host, an (i) beside it brings back the closed "Your meeting's ready" card
 *  (founder UAT 2026-12-10: like Meet's meeting-details icon; the card itself, not a side panel). */
export function MeetingCallTitle({ name, conversationId, chat, start = false }: { name: string; conversationId: string | null; chat: ChatKind; start?: boolean }) {
  const meeting = chat?.kind === 'circle' ? conversationId : null;
  const { info } = useMeetingInfo(meeting);
  const shown = useMeetingReady(meeting);
  const title = <h2 className="truncate text-lg font-semibold" data-testid="call-screen-name">{name}</h2>;
  if (!meeting || !info?.isHost) return title;
  return (
    <div className={`flex items-center gap-1 ${start ? 'justify-start' : 'justify-center'}`}>
      {title}
      <button type="button" aria-label={MEETING_COPY.meetingDetails} aria-pressed={shown} onClick={() => showMeetingReady(meeting)} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white/80 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white" data-testid="meeting-details-button">
        <Info className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}
