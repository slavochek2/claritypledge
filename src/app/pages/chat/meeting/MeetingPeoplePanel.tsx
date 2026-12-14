/**
 * @file MeetingPeoplePanel.tsx
 * @description P1825 §4: the call's People panel with a meeting's extras: Add people (P1820) and, for the host while someone
 * waits, the "Waiting to be admitted" section. Any other call gets the plain panel (both extras render nothing there).
 */
import { type ComponentProps } from 'react';
import { CallPeoplePanel } from '@/app/components/calls/CallPeoplePanel';
import { MeetingPeopleAction } from './MeetingCallExtras';
import { MeetingWaitingSection } from './MeetingWaitingSection';
import { useWaitingSectionShown } from './use-host-waiting';
import { useMeetingGuests } from './use-meeting-guests';
import { useRoomCall } from '@/app/contexts/call-context';

type Props = Omit<ComponentProps<typeof CallPeoplePanel>, 'action' | 'waiting' | 'waitingShown'> & {
  conversationId: string | null;
  chat: { kind: string } | null | undefined;
};

export function MeetingPeoplePanel({ conversationId, chat, ...panel }: Props) {
  const meeting = chat?.kind === 'circle' ? conversationId : null;
  const waitingShown = useWaitingSectionShown(meeting);
  const held = useRoomCall()?.held === true; // P1809: a guest's panel opens no profile
  const guestIds = useMeetingGuests(meeting, panel.people.map((p) => p.identity).join('|'));
  return (
    <CallPeoplePanel
      {...panel}
      action={<MeetingPeopleAction conversationId={conversationId} chat={chat} />}
      waiting={waitingShown ? <MeetingWaitingSection /> : null}
      waitingShown={waitingShown}
      guestIds={guestIds}
      profileLinks={!held}
    />
  );
}
