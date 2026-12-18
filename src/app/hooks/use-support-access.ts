/** P1555: whether this person sees ClarityPledge Support; `loaded` is false until the server has answered. */
import { useEffect, useState } from 'react';
import { useAuth } from '@/auth';
import { getSupportAccess, type SupportAccess } from '@/app/data/support-access';

/**
 * The bottom bar and the menus also render where no AuthProvider is above them (tests, a page outside the app);
 * there nobody is signed in and Support stays hidden. useAuth reads the context before it throws, so the hook
 * order is the same either way.
 */
function useSignedInId(): string | null {
  try {
    return useAuth().user?.id ?? null;
  } catch {
    return null;
  }
}

export function useSupportAccess(): SupportAccess & { loaded: boolean } {
  const userId = useSignedInId();
  const [state, setState] = useState<{ userId: string; access: SupportAccess } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    void getSupportAccess(userId).then((access) => { if (live) setState({ userId, access }); });
    return () => { live = false; };
  }, [userId]);
  const current = state && state.userId === userId ? state.access : null;
  return { visible: current?.visible ?? false, aiEnabled: current?.aiEnabled ?? false, loaded: current !== null };
}
