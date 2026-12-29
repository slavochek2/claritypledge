/**
 * @file GuestDoor.tsx
 * @description P1809 D7: what stands under the title and tile of a meeting link's door (SignedOutDoor.tsx). First the three choices: people are
 * asked to register first (P1955), Google, then email, then "Join as guest" as the quiet last one. For a guest: a name, "Ask to
 * join", and the terms line under it: the press is the acceptance (D13).
 */
import { useLanguage } from '@/i18n/use-language';
import { useCallback, useEffect, useRef } from 'react';
import { GoogleAuthButton } from '@/app/components/auth/google-auth-button';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SignupTermsLine } from '@/app/components/legal/signup-terms-line';
import { GUEST_NAME_MAX } from '@/app/data/guest-account';
import { PRIMARY_ACTION_ATTR, usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import type { GuestEntry } from './use-guest-entry';
import { DARK_ERROR, DARK_GOOGLE, DARK_INPUT, DARK_PRIMARY, DARK_QUIET, DARK_SECONDARY, DARK_TERMS } from './meeting-dark';
import { DOOR_COPY } from './door-copy';
import { MicQuestion } from './MicQuestion';
import { OtherWays } from './OtherWays';
import type { MicQuestion as Question } from './use-mic-question';

const DOOR_ACTIONS = ['meeting-continue-google', 'meeting-continue-email', 'meeting-continue-guest'] as const;
const NAME_ACTIONS = ['guest-ask-to-join'] as const;

/** The three ways in. `returnTo` is this meeting's path: Google brings the person back to it. `beforeLeave` reads the link again: a
 *  dead one makes no account. */
export function DoorChoice({ returnTo, beforeLeave, onEmail, onGuest }: { returnTo: string; beforeLeave: () => Promise<boolean>; onEmail: () => void; onGuest: () => void }) {
  useLanguage();
  // P1830: the first screen a guest without an account meets on their phone.
  usePrimaryActionWatch('meeting-link-signed-out', '/m/:code', DOOR_ACTIONS);
  // Google waits for the link to be read: someone who has gone on to the name or the email meanwhile is not taken to Google any more.
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const toGoogle = useCallback(async () => (await beforeLeave()) && here.current, [beforeLeave]);
  return (
    <div className="flex w-full flex-col gap-3">
      {/* Google can create an account from here, and the press is the acceptance: the terms stand above it (P1781). */}
      <SignupTermsLine verb="continuing" className={DARK_TERMS} />
      <div className={DARK_GOOGLE} {...{ [PRIMARY_ACTION_ATTR]: 'meeting-continue-google' }}>
        <GoogleAuthButton context="meeting-link" source="signup" redirect={returnTo} beforeLeave={toGoogle} className={DARK_PRIMARY} />
      </div>
      <Button variant="outline" className={`h-11 w-full ${DARK_SECONDARY}`} onClick={onEmail} data-testid="door-continue-email" {...{ [PRIMARY_ACTION_ATTR]: 'meeting-continue-email' }}>
        {DOOR_COPY.continueEmail}
      </Button>
      <Button variant="ghost" className={`h-11 w-full ${DARK_QUIET}`} onClick={onGuest} data-testid="door-continue-guest" {...{ [PRIMARY_ACTION_ATTR]: 'meeting-continue-guest' }}>
        {DOOR_COPY.continueGuest}
      </Button>
    </div>
  );
}

/** The guest's name. Without `onOtherWays` (a guest already, or the press is running) there is nothing to go back to. */
export function DoorName({ entry, question, onOtherWays }: { entry: GuestEntry; question: Question; onOtherWays?: () => void }) {
  useLanguage();
  usePrimaryActionWatch('meeting-link-guest-name', '/m/:code', NAME_ACTIONS);
  const { error } = entry;
  const problem = error === 'name' ? DOOR_COPY.missingName : error === 'failed' ? DOOR_COPY.failed : null;
  return (
    <form
      className="flex w-full flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void entry.submit();
      }}
      data-testid="door-name"
    >
      <Input
        value={entry.name}
        onChange={(e) => entry.setName(e.target.value)}
        maxLength={GUEST_NAME_MAX}
        placeholder={DOOR_COPY.nameLabel}
        aria-label={DOOR_COPY.nameLabel}
        autoComplete="name"
        autoFocus={onOtherWays !== undefined} // they pressed to get here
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
      {onOtherWays && <OtherWays onPress={onOtherWays} />}
    </form>
  );
}
