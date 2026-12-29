/**
 * @file SignedOutDoor.tsx
 * @description The door (P1809 D7) for someone with no account: the three choices, the guest's name or the email form, one under the same
 * title and tile (P1955). A held account with no profile yet (back before pressing "Ask to join") goes straight to the name.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef, type ReactNode } from 'react';
import type { MeetingDoor } from '@/app/data/meeting-service';
import { DOOR_COPY } from './door-copy';
import { DoorChoice, DoorName } from './GuestDoor';
import { DoorEmail } from './DoorEmail';
import { JoinScreen } from './MeetingShell';
import { useDoorEmail } from './use-door-email';
import { useDoorStep } from './use-door-step';
import type { GuestEntry } from './use-guest-entry';
import type { MicQuestion } from './use-mic-question';

/** Null while the server has not said who invites. A guest's own browser never asks it: the ordinary words stand then. */
function titleOf(door: MeetingDoor | null, held: boolean): string | null {
  if (door?.hostName) return DOOR_COPY.invited(door.hostName);
  return door || held ? DOOR_COPY.heading : null;
}

export function SignedOutDoor({ entry, held, door, tile, question, returnTo, beforeLeave }: {
  entry: GuestEntry;
  held: boolean;
  door: MeetingDoor | null;
  tile: ReactNode;
  question: MicQuestion;
  /** This meeting's path: Google and the emailed link bring the person back to it. */
  returnTo: string;
  /** Reads the link again: a dead one makes no account. */
  beforeLeave: () => Promise<boolean>;
}) {
  useLanguage();
  const { step, sent, open, back, noteSent } = useDoorStep();
  // An ordinary sign-in from a guest's session would make a second account and lose the guest's meeting: only the name is offered there.
  const at = entry.busy || held ? 'name' : step;
  const form = useDoorEmail({ name: entry.name, returnTo, beforeLeave, shown: at === 'email', sent, noteSent });
  const { drop } = question;
  useEffect(() => {
    if (at !== 'name') drop(); // back from the name, also with the browser's own Back: the press that opened the question goes nowhere
  }, [at, drop]);
  const { name, setName, withdraw } = entry;
  const was = useRef(step);
  useEffect(() => {
    if (was.current === 'name' && step !== 'name') withdraw(); // also while "Ask to join" runs, when the name stays up until it ends
    was.current = step;
  }, [step, withdraw]);
  useEffect(() => {
    if (sent && !name) setName(sent.name); // the page was loaded again: "Send it again" needs it
  }, [sent, name, setName]);
  return (
    <JoinScreen testId="meeting-link-signed-out" title={titleOf(door, held || entry.busy)} tile={tile}>
      {at === 'choice' && <DoorChoice returnTo={returnTo} beforeLeave={beforeLeave} onEmail={() => open('email')} onGuest={() => open('name')} />}
      {at === 'name' && <DoorName entry={entry} question={question} onOtherWays={entry.busy || held ? undefined : back} />}
      {at === 'email' && <DoorEmail form={form} name={entry.name} setName={entry.setName} onOtherWays={back} />}
    </JoinScreen>
  );
}
