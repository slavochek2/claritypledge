import { useEffect, useRef } from 'react';

const EVENT = 'cp-terms-accepted';

/** Two popups can be open on one page (the site's and a letter's). One answer closes both, for that account only. */
export function announceTermsAccepted(userId: string): void {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: userId }));
}

export function useOnTermsAccepted(userId: string | undefined, onAccepted: () => void): void {
  const latest = useRef({ userId, onAccepted });
  useEffect(() => { latest.current = { userId, onAccepted }; });
  useEffect(() => {
    const handle = (e: Event) => {
      if ((e as CustomEvent<string>).detail === latest.current.userId) latest.current.onAccepted();
    };
    window.addEventListener(EVENT, handle);
    return () => window.removeEventListener(EVENT, handle);
  }, []);
}
