/**
 * @file MeetingPeoplePanel.tsx
 * @description P1825 §4: the call's People panel with a meeting's extras: Add people (P1820) and, for the host while someone
 * waits, the "Waiting to be admitted" section. Any other call gets the plain panel (both extras render nothing there).
 */
import { useLanguage } from '@/i18n/use-language';
import { type ComponentProps } from 'react';
import { CallPeoplePanel } from '@/app/components/calls/CallPeoplePanel';
import { MeetingPeopleAction } from './MeetingCallExtras';
import { MeetingWaitingSection } from './MeetingWaitingSection';
import { useWaitingSectionShown } from './use-host-waiting';
import { useMeetingGuests } from './use-meeting-guests';
import { usePeopleInRooms } from '@/app/components/calls/breakout/use-people-in-rooms';
import { useRoomCall } from '@/app/contexts/call-context';
import { useHostControls } from '@/app/components/calls/use-host-controls';

type Props = Omit<ComponentProps<typeof CallPeoplePanel>, 'action' | 'waiting' | 'waitingShown' | 'host'> & {
  conversationId: string | null;
  chat: { kind: string } | null | undefined;
};

export function MeetingPeoplePanel({ conversationId, chat, ...panel }: Props) {
  useLanguage();
  const meeting = chat?.kind === 'circle' ? conversationId : null;
  const waitingShown = useWaitingSectionShown(meeting);
  const call = useRoomCall();
  const people = usePeopleInRooms(panel.people, call);
  const held = call?.held === true; // P1809: a guest's panel opens no profile
  const guestIds = useMeetingGuests(meeting, people.map((p) => p.identity).join('|'));
  // P1865: the host's controls. The panel is mounted only while the list is open, so this reads once per opening.
  const isEvent = chat?.kind === 'event';
  const host = useHostControls(call?.callId ?? null, !held && (chat?.kind === 'circle' || chat?.kind === 'group' || isEvent), isEvent);
  return (
    <CallPeoplePanel
      {...panel}
      people={people}
      host={host}
      action={<MeetingPeopleAction conversationId={conversationId} chat={chat} />}
      waiting={waitingShown ? <MeetingWaitingSection /> : null}
      waitingShown={waitingShown}
      guestIds={guestIds}
      profileLinks={!held}
    />
  );
}
