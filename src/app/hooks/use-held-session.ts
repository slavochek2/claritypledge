import { useAuth } from '@/auth';
import { isHeldSession } from '@/app/data/guest-account';

/** P1809: true while the signed-in session is a guest's held account (no email, meeting only). */
export function useIsHeldSession(): boolean {
  const { session } = useAuth();
  return isHeldSession(session);
}
