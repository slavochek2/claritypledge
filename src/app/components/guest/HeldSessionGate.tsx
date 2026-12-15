/**
 * @file HeldSessionGate.tsx
 * @description P1809 D4: the one place that keeps a held account inside its meeting. Mounted around the route table: a held
 * session on any route outside the meeting sees "Sign up to continue" instead of the page (so the page's own reads never run).
 * Registered and signed-out people pass through untouched.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { classifyCallbackFailure } from '@/auth/callback-failure';
import { useIsHeldSession } from '@/app/hooks/use-held-session';
import { chatIdOfPath, heldReturnPath, isHeldAllowedPath, rememberGuestChat } from '@/app/data/guest-scope';
import { GUEST_REFUSED_EVENT } from '@/lib/guest-refusal';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { HeldSignUpPanel } from './HeldSignUpPanel';
import { SignUpToContinue } from './SignUpToContinue';
import { HeldContext } from './held-context';

/** Still a guest after the sign-up trip: they turned back at Google, or the login belongs to another account. Back to the meeting. */
function BackFromSignUp() {
  const [taken, setTaken] = useState<boolean | null>(null);
  useEffect(() => {
    void classifyCallbackFailure().then((f) => setTaken(f.supabaseError === 'identity_already_exists'));
  }, []);
  return taken === null ? null : <Navigate to={heldReturnPath()} replace state={{ heldTaken: taken }} />;
}

export function HeldSessionGate({ children }: { children: ReactNode }) {
  const held = useIsHeldSession();
  const { pathname, state } = useLocation();
  const taken = (state as { heldTaken?: boolean } | null)?.heldTaken === true; // set by the sign-up return page
  const chatId = held ? chatIdOfPath(pathname) : null;
  useEffect(() => {
    if (chatId) rememberGuestChat(chatId);
  }, [chatId]);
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
  if (held && !isHeldAllowedPath(pathname)) return <SignUpToContinue />;
  return (
    <HeldContext.Provider value={held}>
      {children}
      {held && (
        <Dialog open={refused} onOpenChange={setRefused}>
          <DialogContent className="max-w-sm" data-testid="guest-refused">
            <DialogHeader>
              <DialogTitle>Sign up to continue</DialogTitle>
              <DialogDescription className="sr-only">Sign up to continue</DialogDescription>
            </DialogHeader>
            <HeldSignUpPanel taken={taken} />
          </DialogContent>
        </Dialog>
      )}
    </HeldContext.Provider>
  );
}
