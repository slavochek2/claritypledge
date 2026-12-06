/** P1780: the share stage's layout switch (CallShareStage.tsx). */
import { useEffect, useState } from 'react';

/** Phone layout: narrow, or a touch-only screen held sideways (short). */
export function useSharePhoneLayout(): boolean {
  const query = '(max-width: 639px), (pointer: coarse) and (max-height: 500px)';
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(query);
    const sync = () => setPhone(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return phone;
}

