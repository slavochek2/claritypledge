/**
 * @file HeldSignUpPanel.tsx
 * @description P1809: "Sign up" for a held account. It ADDS a login to the same account (Google link, or an email link), so
 * everything the guest did stays theirs. Never signInWithOtp/signUp/signInWithOAuth: those make a second account. When the
 * Google identity or email already belongs to another account, the person is offered a normal "Sign in" instead.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/auth';
import { addEmailToHeld, linkGoogleToHeld, type HeldSignUpResult } from '@/app/data/guest-account';
import { heldReturnPath, lastGuestCode } from '@/app/data/guest-scope';

type Phase = 'closed' | 'options' | 'email-sent' | 'taken';

export function HeldSignUpPanel({ returnTo, secondary = false, taken = false, signInTo, signInFirst = false }: {
  returnTo?: string;
  /** The screen already has its one filled button (Rejoin): "Sign up" is the blue-bordered one. */
  secondary?: boolean;
  /** Where "Sign in" goes afterwards; the meeting link when absent (never `returnTo`: another account may not be in that chat). */
  signInTo?: string;
  /** "Sign in" is offered at once, beside "Sign up". */
  signInFirst?: boolean;
  /** Google answered that the login belongs to another account. */
  taken?: boolean;
}) {
  useLanguage();
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const [phase, setPhase] = useState<Phase>(taken ? 'taken' : 'closed');
  const [email, setEmail] = useState('');
  const [takenEmail, setTakenEmail] = useState<string | null>(null); // null: the Google login was the taken one
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = returnTo ?? heldReturnPath();

  const settle = (r: HeldSignUpResult, address: string | null = null) => {
    setBusy(false);
    if (r.kind === 'taken') {
      setTakenEmail(address);
      setPhase('taken');
    } else if (r.kind === 'check_email') setPhase('email-sent');
    else if (r.kind === 'error') setError(t`We couldn't do that. Please try again.`);
  };

  const google = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    settle(await linkGoogleToHeld(target).catch((): HeldSignUpResult => ({ kind: 'error' })));
  };

  const sendEmail = async () => {
    if (busy) return;
    const value = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(value)) {
      setError(t`Enter your email address.`);
      return;
    }
    setBusy(true);
    setError(null);
    settle(await addEmailToHeld(value, target).catch((): HeldSignUpResult => ({ kind: 'error' })), value);
  };

  // A normal sign-in is another account: the held session ends here, and /login (which bounces a signed-in person) opens.
  const signIn = async () => {
    if (busy) return; // a sign-up is on its way: ending the session now would lose it
    const code = lastGuestCode();
    setBusy(true);
    setError(null);
    try {
      await signOut({ scope: 'local' });
    } catch {
      return settle({ kind: 'error' }); // still signed in as the guest: the login page would only send them back
    }
    navigate(`/login?redirect=${encodeURIComponent(signInTo ?? (code ? `/m/${code}` : '/feed'))}`);
  };

  const problem = error && (
    <p className="text-sm text-red-600" role="alert" data-testid="held-sign-up-error">
      {error}
    </p>
  );

  if (phase === 'closed') {
    return (
      <>
        <Button size="lg" variant={secondary ? 'outline' : 'default'} className="w-full" data-testid="held-sign-up" disabled={busy} onClick={() => { setError(null); setPhase('options'); }}>
          <Trans>Sign up</Trans>
        </Button>
        {signInFirst && (
          <Button size="lg" variant="outline" className="w-full" data-testid="held-sign-in" disabled={busy} onClick={signIn}>
            <Trans>Sign in</Trans>
          </Button>
        )}
        {problem}
      </>
    );
  }

  if (phase === 'email-sent') {
    return (
      <p className="text-sm text-muted-foreground" role="status" data-testid="held-sign-up-sent">
        <Trans>We sent a link to {email.trim()}. Open it to finish signing up. Everything from this meeting stays yours.</Trans>
      </p>
    );
  }

  return (
    <div className="flex w-full flex-col gap-3" data-testid="held-sign-up-options">
      {phase === 'taken' && (
        <p className="break-words text-sm text-muted-foreground" role="alert" data-testid="held-sign-up-taken">
          {takenEmail != null
            ? <Trans>{takenEmail} already belongs to an account. Sign in to use it.</Trans>
            : <Trans>That login already belongs to an account. Sign in to use it.</Trans>}
        </p>
      )}
      <Button size="lg" variant={phase === 'taken' || secondary ? 'outline' : 'default'} className="h-auto min-h-10 w-full whitespace-normal py-2" onClick={google} disabled={busy} data-testid="held-sign-up-google">
        <Trans>Continue with Google</Trans>
      </Button>
      <form
        className="flex flex-col gap-3"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void sendEmail();
        }}
      >
        <Input
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder={t`Email address`}
          aria-label={t`Email address`}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="h-11"
          disabled={busy} data-testid="held-sign-up-email"
        />
        <Button type="submit" size="lg" variant="outline" className="w-full" disabled={busy} data-testid="held-sign-up-send">
          <Trans>Email me a link</Trans>
        </Button>
      </form>
      {problem}
      <Button type="button" size="lg" variant={phase === 'taken' && !secondary ? 'default' : 'outline'} className="w-full" onClick={signIn} disabled={busy} data-testid="held-sign-in">
        <Trans>Sign in</Trans>
      </Button>
    </div>
  );
}
