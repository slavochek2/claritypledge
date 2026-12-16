/**
 * @file LeftoverGuestHome.tsx
 * @description P1809 D13 (founder, 2026-12-16): the home page for a browser still signed in as a guest. Out of the meeting, the guest
 * session ends in this browser and the normal site shows. It is kept, with "Sign up to continue", while it still has a use:
 * in a meeting or waiting for one in any tab, the after-call offer open in another tab, or a sign-up email on its way. When that
 * cannot be read it is kept too.
 */
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/auth';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { lastGuestCode } from '@/app/data/guest-scope';
import { endUnusedGuestSession, isGuestSessionInUse } from '@/app/data/guest-session-in-use';
import { peekMeeting } from '@/app/data/meeting-service';
import { whenVisible } from '@/lib/visible-poll';
import { SignUpToContinue } from './SignUpToContinue';

async function stillOfUse(): Promise<boolean> {
  if (await isGuestSessionInUse()) return true;
  const code = lastGuestCode();
  if (!code) return false;
  const { state } = await peekMeeting(code);
  return state === 'member' || state === 'waiting';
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
    let cancel = () => {};
    async function look() {
      const use = await stillOfUse();
      if (!live) return;
      if (document.visibilityState === 'hidden') return lookWhenVisible(); // hidden meanwhile: no request, and a fresh look later
      if (!use) await endUnusedGuestSession(async () => {
        if (live && document.visibilityState !== 'hidden') await end.current({ scope: 'local' });
      }); // the gate then lets the page through, and this is gone
      if (live) setKept(true); // still of use (a tab may have started using it just now), or the sign-out ended nothing
    }
    function lookWhenVisible() {
      cancel = whenVisible(() => void look().catch(() => live && setKept(true)));
    }
    lookWhenVisible();
    return () => {
      live = false;
      cancel();
    };
  }, [signingUp]);
  return kept ? <SignUpToContinue /> : <ClarityPageLoader />;
}
