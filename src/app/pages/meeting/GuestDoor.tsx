/**
 * @file GuestDoor.tsx
 * @description P1809 D7: the door of a meeting link for someone with no account, copied from Google Meet. Door 1: "Continue as
 * guest", or sign in; since the founder's 2026-12-15 review it names the host and has one sign-in choice (an account can be made there). Door 2: a name, "Ask to join", and the terms
 * line under it: the press is the acceptance (D13).
 */
import { useLanguage } from '@/i18n/use-language';
import type { ReactNode } from 'react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { SignupTermsLine } from '@/app/components/legal/signup-terms-line';
import { GUEST_NAME_MAX } from '@/app/data/guest-account';
import type { MeetingDoor } from '@/app/data/meeting-service';
import { PRIMARY_ACTION_ATTR, usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import type { GuestEntry } from './use-guest-entry';
import { DARK_ERROR, DARK_INPUT, DARK_MUTED, DARK_PRIMARY, DARK_SECONDARY, DARK_TERMS } from './meeting-dark';
import { DOOR_COPY } from './door-copy';
import { MicQuestion } from './MicQuestion';
import type { MicQuestion as Question } from './use-mic-question';

const DOOR_ACTIONS = ['meeting-continue-guest', 'meeting-sign-in'] as const;
const NAME_ACTIONS = ['guest-ask-to-join'] as const;

/** Door 1: who invites, the person's own tile, and the two ways in. `door` is null until the server says whose meeting it is. */
export function DoorChoice({ door, tile, onGuest, onSignIn }: { door: MeetingDoor | null; tile: ReactNode; onGuest: () => void; onSignIn: () => void }) {
  useLanguage();
  // P1830: the first screen a guest without an account meets on their phone.
  usePrimaryActionWatch('meeting-link-signed-out', '/m/:code', DOOR_ACTIONS);
  return (
    <>
      {door ? (
        <h1 className="max-w-full break-words text-xl font-semibold">{door.hostName ? DOOR_COPY.invited(door.hostName) : DOOR_COPY.heading}</h1>
      ) : (
        <Skeleton className="h-7 w-56 bg-neutral-700" />
      )}
      {tile}
      <div className="flex w-full flex-col gap-3">
        <Button size="lg" className={`w-full ${DARK_PRIMARY}`} onClick={onGuest} data-testid="door-continue-guest" {...{ [PRIMARY_ACTION_ATTR]: 'meeting-continue-guest' }}>
          {DOOR_COPY.continueGuest}
        </Button>
        <p className={`text-sm ${DARK_MUTED}`}>{DOOR_COPY.orSignIn}</p>
        <Button size="lg" variant="outline" className={`w-full ${DARK_SECONDARY}`} onClick={onSignIn} {...{ [PRIMARY_ACTION_ATTR]: 'meeting-sign-in' }}>
          {DOOR_COPY.signIn}
        </Button>
      </div>
    </>
  );
}

/** Back from the name to door 1: a step inside the page, with the look and place of the page's own Back. */
export function DoorBack({ onBack }: { onBack: () => void }) {
  useLanguage();
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onBack}
      className="-ml-2 mb-4 inline-flex min-h-11 items-center gap-1 px-3 text-sm text-neutral-200 hover:bg-white/10 hover:text-white"
      data-testid="door-back"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
      {DOOR_COPY.back}
    </Button>
  );
}

/** Door 2. Its Back (to door 1) is the page's own, drawn by the page. */
export function DoorName({ entry, tile, question }: { entry: GuestEntry; tile: ReactNode; question: Question }) {
  useLanguage();
  usePrimaryActionWatch('meeting-link-guest-name', '/m/:code', NAME_ACTIONS);
  const { error } = entry;
  const problem = error === 'name' ? DOOR_COPY.missingName : error === 'failed' ? DOOR_COPY.failed : null;
  return (
    <form
      className="flex w-full flex-col gap-4 text-left"
      onSubmit={(e) => {
        e.preventDefault();
        void entry.submit();
      }}
      data-testid="door-name"
    >
      <h1 className="text-center text-xl font-semibold">{DOOR_COPY.nameHeading}</h1>
      {tile}
      <Input
        value={entry.name}
        onChange={(e) => entry.setName(e.target.value)}
        maxLength={GUEST_NAME_MAX}
        placeholder={DOOR_COPY.nameLabel}
        aria-label={DOOR_COPY.nameLabel}
        autoComplete="name"
        disabled={entry.busy}
        className={DARK_INPUT}
        data-testid="door-name-input"
      />
      {question.open ? <MicQuestion question={question} action="guest-ask-to-join" /> : (
        <Button type="submit" size="lg" className={`w-full ${DARK_PRIMARY}`} disabled={entry.busy} data-testid="door-ask" {...{ [PRIMARY_ACTION_ATTR]: 'guest-ask-to-join' }}>
          {DOOR_COPY.ask}
        </Button>
      )}
      {problem && (
        <p className={`text-center text-sm ${DARK_ERROR}`} role="alert" data-testid="door-error">
          {problem}
        </p>
      )}
      <SignupTermsLine verb="joining" className={DARK_TERMS} />
    </form>
  );
}
