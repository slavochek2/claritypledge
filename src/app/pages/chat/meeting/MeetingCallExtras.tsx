/**
 * @file MeetingCallExtras.tsx
 * @description P1748 §3/§8, P1820 §4/§5: what a meeting's call screen adds. Above the controls: the host's waiting list
 * and the "Your meeting's ready" card. In the People panel: Add people, for the host. Each renders nothing for any
 * other call, and nothing for a member who is not the host.
 */
import { useEffect, useRef, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import { Button } from '@/components/ui/button';
import { AddPeopleDialog } from './AddPeopleDialog';
import { MeetingReadyCard } from './MeetingReadyCard';
import { MeetingWaitingBar } from './MeetingWaitingBar';
import { MEETING_COPY } from './meeting-copy';
import { resetMeetingReady } from './meeting-ready-store';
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

export function MeetingCallExtras({ conversationId, chat, active = true }: { conversationId: string | null; chat: ChatKind; active?: boolean }) {
  useForgetClosedCardWhenCallEnds(chat?.kind === 'circle' ? conversationId : null);
  if (!active || !conversationId || chat?.kind !== 'circle') return null;
  return (
    <div className="flex flex-col gap-1">
      <MeetingWaitingBar key={conversationId} conversationId={conversationId} className="mx-auto w-full max-w-md rounded-xl border-b-0" />
      <MeetingReadyCard conversationId={conversationId} />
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
