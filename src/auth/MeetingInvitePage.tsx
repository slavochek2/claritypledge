/**
 * @file MeetingInvitePage.tsx
 * @module auth
 *
 * P1748: the page a meeting email invite opens. Route: /auth/meeting-invite?ticket=…
 *
 * Modelled on EventLinkPage: the first look (`peekInvite`) spends nothing, so a mail scanner that opens the link
 * changes nothing. Only the human press redeems the ticket (single use) and answers with where to go next: a
 * sign-in link into the meeting. Someone with no account gives a name first. When the invite cannot be used
 * (used, expired, restricted, gone) the page says so and offers the normal sign-in the server named.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { analytics } from '@/lib/mixpanel';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { ConsentNotice } from '@/app/components/legal/consent-notice';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { peekInvite, redeemInvite, type InvitePeek } from '@/app/data/meeting-service';
import { loginReasonText, safeAppPath } from './event-link-path';

function Shell({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <section
      className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-sm flex-col items-center justify-center gap-6 px-4 py-10 text-center"
      data-testid={testId}
    >
      {children}
    </section>
  );
}

function MissingState() {
  const navigate = useNavigate();
  return (
    <Shell testId="meeting-invite-missing">
      <h1 className="text-2xl font-bold text-foreground"><Trans>This link is incomplete</Trans></h1>
      <p className="text-muted-foreground"><Trans>Open the button in your email again, or sign in.</Trans></p>
      <Button size="lg" className="w-full" onClick={() => navigate('/login')}>
        <Trans>Sign in</Trans>
      </Button>
    </Shell>
  );
}

function OfflineState() {
  return (
    <Shell testId="meeting-invite-offline">
      <h1 className="text-2xl font-bold text-foreground"><Trans>We couldn&apos;t reach the server</Trans></h1>
      <p className="text-muted-foreground"><Trans>Check your connection and reload this page.</Trans></p>
      <Button size="lg" className="w-full" onClick={() => window.location.reload()}>
        <Trans>Try again</Trans>
      </Button>
    </Shell>
  );
}

function LoginState({ peek }: { peek: InvitePeek }) {
  useLanguage();
  const navigate = useNavigate();
  const reason = peek.state === 'used' || peek.state === 'expired' || peek.state === 'restricted' ? peek.state : 'unknown';
  const to = safeAppPath(peek.to) ?? '/login';
  return (
    <Shell testId="meeting-invite-login">
      <h1 className="text-2xl font-bold text-foreground"><Trans>Sign in to continue</Trans></h1>
      <p className="text-muted-foreground" data-testid="meeting-invite-reason">{loginReasonText(reason)}</p>
      <Button size="lg" className="w-full" onClick={() => navigate(to, { replace: true })}>
        <Trans>Sign in</Trans>
      </Button>
    </Shell>
  );
}

function NameField({ name, onChange, showError }: { name: string; onChange: (v: string) => void; showError: boolean }) {
  return (
    <div className="flex flex-col gap-1.5 text-left">
      <Label htmlFor="meeting-invite-name"><Trans>Your name</Trans></Label>
      <Input
        id="meeting-invite-name"
        value={name}
        onChange={(e) => onChange(e.target.value)}
        autoComplete="name"
        aria-invalid={showError}
        aria-describedby={showError ? 'meeting-invite-name-missing' : undefined}
      />
      {showError && (
        <p id="meeting-invite-name-missing" className="text-sm text-red-600" role="alert">
          <Trans>Please enter your name.</Trans>
        </p>
      )}
    </div>
  );
}

function InviteHost({ host }: { host: InvitePeek['host'] }) {
  useLanguage();
  const hostName = host?.name?.trim() || t`Someone`;
  return (
    <div className="flex flex-col items-center gap-3">
      <GravatarAvatar
        name={host?.name ?? t`Host`}
        photoUrl={host?.avatarUrl ?? undefined}
        avatarColor={host?.avatarColor ?? undefined}
        isPledger={host?.hasPledged ?? false}
        size="xl"
      />
      <h1 className="text-lg font-semibold text-foreground" data-testid="meeting-invite-host"><Trans>{hostName} invited you to a meeting</Trans></h1>
    </div>
  );
}

function InviteForm({ peek, ticket, failed, setFailed }: { peek: InvitePeek; ticket: string; failed: boolean; setFailed: (v: boolean) => void }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [askName, setAskName] = useState(false);
  const [busy, setBusy] = useState(false);

  const join = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const to = safeAppPath(await redeemInvite(ticket, CURRENT_TERMS_VERSION, peek.hasAccount ? null : name.trim()));
      if (!to) throw new Error('no destination');
      // As the event email button (EventLinkPage): the sign-in link runs in /auth/verify.
      navigate(to, { replace: true });
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  // P955: Join is never rendered disabled in the initial state; a missing name is said on press.
  const nameMissing = !peek.hasAccount && name.trim().length === 0;
  return (
    <Shell testId="meeting-invite-page">
      <div className="w-full rounded-2xl border border-border bg-card p-6 shadow-sm">
        <InviteHost host={peek.host} />
        <form
          className="mt-6 flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (busy) return;
            if (nameMissing) {
              setAskName(true);
              return;
            }
            void join();
          }}
        >
          {!peek.hasAccount && (
            <NameField
              name={name}
              onChange={(v) => {
                setName(v);
                setAskName(false);
              }}
              showError={askName && nameMissing}
            />
          )}
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            <Trans>Join</Trans>
          </Button>
          <ConsentNotice />
        </form>
      </div>
      {failed && (
        <p className="text-sm text-red-600" role="alert" data-testid="meeting-invite-error">
          <Trans>We couldn&apos;t reach the server. Check your connection and press Join again.</Trans>
        </p>
      )}
    </Shell>
  );
}

export function MeetingInvitePage() {
  useLanguage();
  const ticket = new URLSearchParams(window.location.search).get('ticket') ?? '';
  const [peek, setPeek] = useState<InvitePeek | null>(null);
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    analytics.stopSessionRecording();
  }, []);

  useEffect(() => {
    if (!ticket || started.current) return;
    started.current = true;
    peekInvite(ticket)
      .then(setPeek)
      .catch(() => setFailed(true));
  }, [ticket]);

  if (!ticket) return <MissingState />;
  if (failed && !peek) return <OfflineState />;
  if (!peek) return <ClarityPageLoader />;
  if (peek.state !== 'ok') return <LoginState peek={peek} />;
  return <InviteForm peek={peek} ticket={ticket} failed={failed} setFailed={setFailed} />;
}
