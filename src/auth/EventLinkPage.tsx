/**
 * @file EventLinkPage.tsx
 * @module auth
 *
 * P1380: the page every event-email button opens. Route: /auth/event-link?ticket=…
 * It shows whose button it is the way Google's account chooser does: photo, name, "Continue as Anna".
 * How it works, and why it takes a press: use-email-link.ts.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { LetterPrimaryCta } from '@/app/components/letters/letter-primary-cta';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { loginReasonText } from './event-link-path';
import { ticketInAddress, useEmailLink, type EmailLinkPerson } from './use-email-link';

const EVENT = { fn: 'event-email-link', fallback: '/events' };
const firstName = (name: string | null) => name?.trim().split(/\s+/)[0] || null;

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

function Missing() {
  useLanguage();
  const navigate = useNavigate();
  return (
    <Shell testId="event-link-missing">
      <h1 className="text-2xl font-bold text-foreground"><Trans>This link is incomplete</Trans></h1>
      <p className="text-muted-foreground"><Trans>Open the button in your email again, or sign in.</Trans></p>
      <LetterPrimaryCta label={t`Sign in`} onClick={() => navigate('/login')} />
    </Shell>
  );
}

function Offline() {
  useLanguage();
  return (
    <Shell testId="event-link-offline">
      <h1 className="text-2xl font-bold text-foreground"><Trans>We couldn&apos;t reach the server</Trans></h1>
      <p className="text-muted-foreground"><Trans>Check your connection and reload this page.</Trans></p>
      <LetterPrimaryCta label={t`Try again`} onClick={() => window.location.reload()} />
    </Shell>
  );
}

function SignInInstead({ to, reason }: { to: string; reason: string }) {
  useLanguage();
  const navigate = useNavigate();
  return (
    <Shell testId="event-link-login">
      <h1 className="text-2xl font-bold text-foreground"><Trans>Sign in to continue</Trans></h1>
      <p className="text-muted-foreground" data-testid="event-link-reason">{loginReasonText(reason)}</p>
      <LetterPrimaryCta label={t`Sign in`} onClick={() => navigate(to, { replace: true })} />
    </Shell>
  );
}

function ContinueAs({ person, busy, failed, go }: { person: EmailLinkPerson; busy: boolean; failed: boolean; go: () => void }) {
  useLanguage();
  const navigate = useNavigate();
  const first = firstName(person.name);
  return (
    <Shell testId="event-link-page">
      <div className="w-full rounded-2xl border border-border bg-card p-6 shadow-sm">
        <div className="flex flex-col items-center gap-3">
          <GravatarAvatar
            name={person.name ?? t`You`}
            photoUrl={person.avatarUrl ?? undefined}
            avatarColor={person.avatarColor ?? undefined}
            isPledger={person.hasPledged ?? false}
            size="xl"
          />
          <p className="text-lg font-semibold text-foreground" data-testid="event-link-name">{person.name ?? t`Your account`}</p>
          <p className="text-sm text-muted-foreground" data-testid="event-link-event">{person.eventTitle ?? ''}</p>
        </div>
        <div className="mt-6 flex flex-col items-center gap-1">
          <LetterPrimaryCta label={first ? t`Continue as ${first}` : t`Continue`} onClick={go} disabled={busy} />
          <LetterPrimaryCta label={t`Not you? Sign in`} variant="secondary" onClick={() => navigate('/login', { replace: true })} />
        </div>
      </div>
      {failed && (
        <p className="text-sm text-red-600" role="alert" data-testid="event-link-error">
          <Trans>We couldn&apos;t reach the server. Check your connection and press Continue again.</Trans>
        </p>
      )}
    </Shell>
  );
}

export function EventLinkPage() {
  useLanguage();
  const ticket = ticketInAddress();
  const { peek, busy, failed, go } = useEmailLink(EVENT, ticket);

  if (!ticket) return <Missing />;
  if (failed && !peek) return <Offline />;
  if (!peek) return <ClarityPageLoader />;
  if (peek.mode === 'login') return <SignInInstead to={peek.to} reason={peek.reason} />;
  return <ContinueAs person={peek} busy={busy} failed={failed} go={() => void go()} />;
}
