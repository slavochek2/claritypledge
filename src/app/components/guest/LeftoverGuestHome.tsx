/**
 * @file LeftoverGuestHome.tsx
 * @description P1809 D13 (founder, 2026-12-16): the home page for a browser still signed in as a guest. Out of the meeting, the guest
 * session ends in this browser and the normal site shows. It is kept, with "Sign up to continue", while it still has a use:
 * in the meeting or waiting for it, the after-call offer open in another tab, or a sign-up email on its way. When that
 * cannot be read it is kept too.
 */
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/auth';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { lastGuestCode } from '@/app/data/guest-scope';
import { isGuestOfferOpen } from '@/app/data/guest-offer-open';
import { peekMeeting } from '@/app/data/meeting-service';
import { whenVisible } from '@/lib/visible-poll';
import { SignUpToContinue } from './SignUpToContinue';

async function stillOfUse(): Promise<boolean> {
  if (await isGuestOfferOpen()) return true;
  const code = lastGuestCode();
  if (!code) return false;
  const { state } = await peekMeeting(code);
  // Asked again after the read: the call may have ended meanwhile, and its offer opened.
  return state === 'member' || state === 'waiting' || (await isGuestOfferOpen());
}

export function LeftoverGuestHome() {
  const { session, signOut } = useAuth();
  const signingUp = Boolean(session?.user?.new_email); // the mailed link finishes in the browser that asked
  const [kept, setKept] = useState(signingUp);
  const end = useRef(signOut);
  end.current = signOut;
  useEffect(() => {
    if (signingUp) return;
    let live = true;
    const cancel = whenVisible(() => {
      stillOfUse()
        .then(async (use) => {
          if (!live) return;
          if (use) setKept(true);
          else await end.current({ scope: 'local' }); // the gate then lets the page through
        })
        .catch(() => live && setKept(true));
    });
    return () => {
      live = false;
      cancel();
    };
  }, [signingUp]);
  return kept ? <SignUpToContinue /> : <ClarityPageLoader />;
}
