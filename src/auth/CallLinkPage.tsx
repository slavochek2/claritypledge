/**
 * @file CallLinkPage.tsx
 * @module auth
 *
 * P1946: the page the "call me back" email's button opens for somebody who is signed out. Route: /auth/call-link?ticket=…
 * It looks like the page behind the sign-in (CallBackPage) and its buttons do the same: "Call now" signs the reader in and starts the
 * call, "Open the chat" signs them in and opens the chat. Opening it does neither. The topic is not here: whoever holds the link
 * could read it. Somebody already signed in as that person goes straight to CallBackPage, also with a button that was used before;
 * it is not used up by that. How the ticket works, and why it takes a press: use-email-link.ts.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Phone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ArrivalLoader } from '@/components/ui/arrival-loader';
import { DARK_ERROR, DARK_MUTED, DARK_PRIMARY, DARK_TEXT_LINK } from '@/app/pages/meeting/meeting-dark';
import { CALL_REQUEST_COPY } from '@/app/pages/chat/call/call-request';
import { CallBackStage } from '@/app/pages/chat/call/CallBackStage';
import { keepPress, type CallBackPress } from '@/lib/call-back-press';
import { isIOSDevice } from '@/lib/device/is-ios';
import { useAuth } from './useAuth';
import { loginReasonText, safeAppPath } from './event-link-path';
import { loginFor, ticketInAddress, useEmailLink, type EmailLinkPerson } from './use-email-link';

const CHATS_LOGIN = '/login?redirect=%2Fchats';
const CALL = { fn: 'call-request-link', fallback: CHATS_LOGIN };

function Primary({ onClick, busy = false, testId, children }: { onClick: () => void; busy?: boolean; testId?: string; children: ReactNode }) {
  return <Button size="lg" className={`min-h-12 w-full text-base ${DARK_PRIMARY}`} onClick={onClick} disabled={busy} data-testid={testId}>{children}</Button>;
}

function TextButton({ onClick, busy = false, testId, children }: { onClick: () => void; busy?: boolean; testId?: string; children: ReactNode }) {
  return <button type="button" className={DARK_TEXT_LINK} onClick={onClick} disabled={busy} data-testid={testId}>{children}</button>;
}

/** No person to show: the link is cut off, the server is out of reach, or the button no longer signs anybody in. */
function NoCall({ testId, heading, detail, detailTestId, children }: { testId: string; heading: string; detail: string; detailTestId?: string; children: ReactNode }) {
  return (
    <CallBackStage person={null} testId={testId} heading={heading} detail={detail} detailTestId={detailTestId}>
      <div className="flex w-full flex-col items-center gap-2">{children}</div>
    </CallBackStage>
  );
}

function Invited({ person, busy, failed, press }: { person: EmailLinkPerson; busy: boolean; failed: boolean; press: (what: CallBackPress) => void }) {
  useLanguage();
  const navigate = useNavigate();
  const calls = !isIOSDevice();
  const asker = person.askerName ? { name: person.askerName, avatarUrl: person.askerAvatarUrl ?? null, avatarColor: person.askerAvatarColor ?? null } : null;
  const { name } = person;
  // [FOUNDER DECISION: copy]
  return (
    <CallBackStage person={asker} testId="call-link" heading={asker ? CALL_REQUEST_COPY.asked(asker.name) : t`You were invited to call back`}>
      {!calls && <p className={`text-sm ${DARK_MUTED}`}>{CALL_REQUEST_COPY.iphone}</p>}
      <div className="flex w-full flex-col items-center gap-2">
        {calls
          ? (
            <>
              <Primary onClick={() => press('call')} busy={busy} testId="call-link-now"><Phone className="h-5 w-5" aria-hidden="true" />{CALL_REQUEST_COPY.callNow}</Primary>
              <TextButton onClick={() => press('chat')} busy={busy} testId="call-link-chat">{CALL_REQUEST_COPY.openChat}</TextButton>
            </>
          )
          : <Primary onClick={() => press('chat')} busy={busy} testId="call-link-chat">{CALL_REQUEST_COPY.openChat}</Primary>}
        {failed && <p className={`text-sm ${DARK_ERROR}`} role="alert"><Trans>We couldn&apos;t reach the server. Check your connection and try again.</Trans></p>}
      </div>
      <div className={`flex flex-col items-center text-sm ${DARK_MUTED}`}>
        {name && <p className="[overflow-wrap:anywhere]" data-testid="call-link-as"><Trans>This signs you in as {name}.</Trans></p>}
        <TextButton onClick={() => navigate(loginFor(person), { replace: true })} busy={busy}><Trans>Not you? Sign in</Trans></TextButton>
      </div>
    </CallBackStage>
  );
}

export default function CallLinkPage() {
  useLanguage();
  const navigate = useNavigate();
  const { session, sessionChecked } = useAuth();
  const ticket = ticketInAddress();
  const { peek, busy, failed, go } = useEmailLink(CALL, ticket);
  const page = safeAppPath(peek?.page);

  if (!ticket) {
    return (
      <NoCall testId="call-link-missing" heading={t`This link is incomplete`} detail={t`Open the button in your email again, or sign in.`}>
        <Primary onClick={() => navigate(CHATS_LOGIN)}><Trans>Sign in</Trans></Primary>
      </NoCall>
    );
  }
  if (failed && !peek) {
    return (
      <NoCall testId="call-link-offline" heading={t`We couldn't reach the server`} detail={t`Check your connection and reload this page.`}>
        <Primary onClick={() => window.location.reload()}><Trans>Try again</Trans></Primary>
        <TextButton onClick={() => navigate(CHATS_LOGIN)}><Trans>Sign in</Trans></TextButton>
      </NoCall>
    );
  }
  if (!peek || (page && !sessionChecked)) return <ArrivalLoader />;
  if (page && session?.user.id === peek.profileId) return <Navigate to={page} replace />;
  if (peek.mode === 'login') {
    return (
      <NoCall testId="call-link-login" heading={t`Sign in to continue`} detail={loginReasonText(peek.reason)} detailTestId="call-link-reason">
        <Primary onClick={() => navigate(peek.to, { replace: true })}><Trans>Sign in</Trans></Primary>
      </NoCall>
    );
  }
  return <Invited person={peek} busy={busy} failed={failed} press={(what) => void go(() => { if (page) keepPress(page, what); })} />;
}
