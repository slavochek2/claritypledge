/**
 * @file HeldSessionGate.tsx
 * @description P1809 D4: the one place that keeps a held account inside its meeting. Mounted around the route table: a held
 * session on any route outside the meeting sees "Sign up to continue" instead of the page (so the page's own reads never run).
 * Registered and signed-out people pass through untouched.
 */
import { Trans } from '@lingui/react/macro';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigationType } from 'react-router-dom';
import { classifyCallbackFailure } from '@/auth/callback-failure';
import { safeRedirectOrNull } from '@/auth/redirect-allowlist';
import { CHATS_PATH } from '@/app/components/layout/app-shell/shell-nav';
import { useIsHeldSession } from '@/app/hooks/use-held-session';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import { heldReturnPath, isHeldAllowedPath } from '@/app/data/guest-scope';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { GUEST_REFUSED_EVENT } from '@/lib/guest-refusal';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { HeldSignUpPanel } from './HeldSignUpPanel';
import { LeftoverGuestHome } from './LeftoverGuestHome';
import { SignUpToContinue } from './SignUpToContinue';

/** Still a guest after the sign-up trip: they turned back at Google, or the login belongs to another account. Back to the meeting. */
function BackFromSignUp() {
  const [taken, setTaken] = useState<boolean | null>(null);
  useEffect(() => {
    void classifyCallbackFailure().then((f) => setTaken(f.supabaseError === 'identity_already_exists'));
  }, []);
  const { search } = useLocation();
  // Where the sign-up was to lead: another try from the meeting page still leads there (D12.1).
  const returnTo = safeRedirectOrNull(new URLSearchParams(search).get('redirect')) ?? undefined;
  return taken === null ? null : <Navigate to={heldReturnPath()} replace state={{ heldTaken: taken, heldReturnTo: returnTo }} />;
}

/** D11: the guest's call lies over the meeting link and goes on. A press in it that leads outside comes back here with "Sign up
 *  to continue" over the call; one that leads to this meeting's own chat (open in the panel) or the browser's Back says nothing. */
function BackToCall({ onOutside }: { onOutside: () => void }) {
  const { pathname } = useLocation();
  const pressed = useNavigationType() !== 'POP';
  const call = useRoomCall();
  const own = call?.conversationId ? chatPath(call.conversationId) : null;
  const outside = pressed && pathname !== own && !(own && pathname.startsWith(`${own}/`));
  const say = useRef(outside ? onOutside : null); // read once: the redirect below changes the path
  useEffect(() => {
    say.current?.();
    say.current = null;
  }, []);
  return <Navigate to={heldReturnPath()} replace />;
}

export function HeldSessionGate({ children }: { children: ReactNode }) {
  const held = useIsHeldSession();
  const { pathname, state } = useLocation();
  const back = state as { heldTaken?: boolean; heldReturnTo?: string } | null; // set by the sign-up return page
  const taken = back?.heldTaken === true;
  const call = useRoomCall();
  const inCall = !!call && callBusy(call.call.status);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (held && taken) setRefused(true);
  }, [held, taken]);
  useEffect(() => {
    if (!held) return;
    const show = () => setRefused(true);
    window.addEventListener(GUEST_REFUSED_EVENT, show);
    return () => window.removeEventListener(GUEST_REFUSED_EVENT, show);
  }, [held]);
  if (held && pathname === '/auth/callback') return <BackFromSignUp />;
  if (held && !isHeldAllowedPath(pathname)) {
    if (inCall && heldReturnPath() !== '/feed') return <BackToCall onOutside={() => setRefused(true)} />;
    return pathname === '/' && !inCall ? <LeftoverGuestHome /> : <SignUpToContinue />;
  }
  return (
    <>
      {children}
      {held && (
        <Dialog open={refused} onOpenChange={setRefused}>
          <DialogContent className="max-w-sm" data-testid="guest-refused">
            <DialogHeader>
              <DialogTitle><Trans>Sign up to continue</Trans></DialogTitle>
              <DialogDescription className="sr-only"><Trans>Sign up to continue</Trans></DialogDescription>
            </DialogHeader>
            <HeldSignUpPanel taken={taken} returnTo={back?.heldReturnTo} signInTo={back?.heldReturnTo === CHATS_PATH ? CHATS_PATH : undefined} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
