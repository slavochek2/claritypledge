/**
 * @file DoorEmail.tsx
 * @description P1955: the door's email step, under the same title and tile as the rest: a name and an address, then "Check your email" in the
 * same place.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SignupTermsLine } from '@/app/components/legal/signup-terms-line';
import { GUEST_NAME_MAX } from '@/app/data/guest-account';
import { PRIMARY_ACTION_ATTR, usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import { DARK_ERROR, DARK_INPUT, DARK_MUTED, DARK_PRIMARY, DARK_QUIET, DARK_SECONDARY, DARK_TERMS } from './meeting-dark';
import { DOOR_COPY } from './door-copy';
import { OtherWays } from './OtherWays';
import type { DoorEmailState } from './use-door-email';

const EMAIL_ACTIONS = ['meeting-email-link'] as const;

function Problem({ text }: { text: string | null }) {
  return text ? <p className={`text-center text-sm ${DARK_ERROR}`} role="alert" data-testid="door-error">{text}</p> : null;
}

/** The link is on its way. The person opens it from their inbox: it leads back to this meeting. */
function Sent({ form, onOtherWays }: { form: DoorEmailState; onOtherWays: () => void }) {
  useLanguage();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div className="flex w-full flex-col gap-3">
      <div ref={box} tabIndex={-1} role="status" className="flex flex-col gap-1 outline-none" data-testid="door-email-sent">
        <p className="text-base font-semibold">{DOOR_COPY.checkEmail}</p>
        <p className={`break-words text-sm ${DARK_MUTED}`}>{DOOR_COPY.sentTo(form.sentTo ?? '')}</p>
        {form.sentAgain && <p className={`text-sm ${DARK_MUTED}`}>{DOOR_COPY.sentAgain}</p>}
      </div>
      <Problem text={form.error} />
      <Button type="button" variant="outline" className={`h-11 w-full ${DARK_SECONDARY}`} onClick={() => void form.send()} disabled={form.busy} data-testid="door-email-again">
        {form.busy ? DOOR_COPY.sending : DOOR_COPY.sendAgain}
      </Button>
      <Button type="button" variant="ghost" className={`h-11 w-full ${DARK_QUIET}`} onClick={form.change} disabled={form.busy} data-testid="door-email-change">
        {DOOR_COPY.otherEmail}
      </Button>
      <OtherWays onPress={onOtherWays} />
    </div>
  );
}

export function DoorEmail({ form, name, setName, onOtherWays }: { form: DoorEmailState; name: string; setName: (name: string) => void; onOtherWays: () => void }) {
  useLanguage();
  usePrimaryActionWatch('meeting-link-email', '/m/:code', EMAIL_ACTIONS, !form.sentTo);
  if (form.sentTo) return <Sent form={form} onOtherWays={onOtherWays} />;
  return (
    <form
      className="flex w-full flex-col gap-3 [@media(max-height:700px)]:gap-2" // a tall step: its last button stays in view on a short phone
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void form.send();
      }}
      data-testid="door-email"
    >
      {/* The press can create an account: the terms stand above it (P1781). */}
      <SignupTermsLine verb="continuing" className={DARK_TERMS} />
      <Input
        value={name}
        onChange={(e) => { setName(e.target.value); form.clearError(); }}
        maxLength={GUEST_NAME_MAX}
        placeholder={DOOR_COPY.nameLabel}
        aria-label={DOOR_COPY.nameLabel}
        autoComplete="name"
        autoFocus={!name}
        disabled={form.busy}
        className={DARK_INPUT}
        data-testid="door-email-name"
      />
      <Input
        type="email"
        value={form.email}
        onChange={(e) => form.setEmail(e.target.value)}
        placeholder={DOOR_COPY.emailLabel}
        aria-label={DOOR_COPY.emailLabel}
        autoComplete="email"
        autoFocus={Boolean(name)} // the name is known: the address is what is missing, or wrong
        disabled={form.busy}
        className={DARK_INPUT}
        data-testid="door-email-address"
      />
      <Problem text={form.error} />
      <Button type="submit" className={`h-11 w-full ${DARK_PRIMARY}`} disabled={form.busy} data-testid="door-email-send" {...{ [PRIMARY_ACTION_ATTR]: 'meeting-email-link' }}>
        {form.busy ? DOOR_COPY.sending : DOOR_COPY.sendLink}
      </Button>
      <OtherWays onPress={onOtherWays} />
    </form>
  );
}
