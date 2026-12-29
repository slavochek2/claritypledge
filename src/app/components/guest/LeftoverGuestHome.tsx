/**
 * @file LeftoverGuestHome.tsx
 * @description P1809 D13 (founder, 2026-12-16): the home page for a browser still signed in as a guest. Out of the meeting, the guest
 * session ends in this browser and the normal site shows. It is kept, with "Sign up to continue", while it still has a use:
 * in a meeting or waiting for one in any tab, the after-call offer open in another tab, or a sign-up email on its way. When that
 * cannot be read it is kept too.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '@/auth';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { lastGuestCode } from '@/app/data/guest-scope';
import { endUnusedGuestSession, isGuestSessionInUse } from '@/app/data/guest-session-in-use';
import { peekMeeting } from '@/app/data/meeting-service';
import { whenVisible } from '@/lib/visible-poll';
import { SignUpToContinue } from './SignUpToContinue';

/** Aborts `shown` from the moment the tab is hidden, also when it is shown again before the work is over. */
function untilHidden(shown: AbortController): { signal: AbortSignal; done: () => void } {
  const onChange = () => { if (document.visibilityState === 'hidden') shown.abort(); };
  onChange();
  document.addEventListener('visibilitychange', onChange);
  return { signal: shown.signal, done: () => { onChange(); document.removeEventListener('visibilitychange', onChange); } };
}

/** Its one request, the meeting's read, is not sent once `shown` is aborted; the answer then counts for nothing. */
async function stillOfUse(shown: AbortSignal): Promise<boolean> {
  if (await isGuestSessionInUse()) return true;
  const code = lastGuestCode();
  if (!code) return false;
  if (shown.aborted || document.visibilityState === 'hidden') return true;
  const { state } = await peekMeeting(code);
  return state === 'member' || state === 'waiting';
}

export function LeftoverGuestHome() {
  useLanguage();
  const { session, signOut } = useAuth();
  const signingUp = Boolean(session?.user?.new_email); // the mailed link finishes in the browser that asked
  const [kept, setKept] = useState(signingUp);
  const end = useRef(signOut);
  end.current = signOut;
  useEffect(() => {
    if (signingUp) return;
    let live = true;
    let cancel = () => {};
    let shown = new AbortController();
    async function look() {
      shown = new AbortController();
      const { signal, done } = untilHidden(shown);
      try {
        const use = await stillOfUse(signal);
        if (!live) return;
        if (!use) await endUnusedGuestSession(async () => {
          if (live && !signal.aborted && document.visibilityState !== 'hidden') await end.current({ scope: 'local', whileVisible: signal });
        }); // the gate then lets the page through, and this is gone
      } catch (e) {
        if (!signal.aborted) throw e; // a request cut because the tab was hidden: looked at again below
      } finally {
        done();
      }
      if (!live) return;
      if (signal.aborted) return lookWhenVisible(); // hidden meanwhile: no request from then on, and a fresh look once it is shown
      setKept(true); // still of use (a tab may have started using it just now), or the sign-out ended nothing
    }
    function lookWhenVisible() {
      cancel = whenVisible(() => void look().catch(() => live && setKept(true)));
    }
    lookWhenVisible();
    return () => {
      live = false;
      cancel();
      shown.abort(); // a sign-out still preparing must not end a session the next page uses
    };
  }, [signingUp]);
  return kept ? <SignUpToContinue /> : <ClarityPageLoader />;
}
