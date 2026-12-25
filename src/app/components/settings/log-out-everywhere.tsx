/**
 * @file log-out-everywhere.tsx
 * @description P1912: the ordinary Log out ends this device's session only, so a lost phone needs this. The other sessions
 * go first: if the server does not confirm, the person stays signed in here and can press again.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { signOutAgreed } from '@/app/data/before-sign-out';
import { endOtherSessions } from '@/app/data/sign-out';
import { hasStoredAuthToken } from '@/auth/stored-session';
import { Button } from '@/components/ui/button';

const UNCONFIRMED = "We couldn't confirm it. You're still logged in here, and maybe on your other devices. Please try again. "
  + 'If it keeps failing, log out, log in and try once more.';
const ENDED_HERE = "You're logged out here, but we couldn't confirm it for your other devices. Log in and press Log out everywhere again.";
/** The messages are too long for the app's usual 3 seconds. */
const READABLE = { duration: 10_000 };

export function LogOutEverywhere({ userId }: { userId: string }) {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const logOut = async () => {
    setBusy(true);
    try {
      // Asked before anything ends: a person who keeps an unsent recording has logged out nowhere.
      if (!(await signOutAgreed())) return;
      if (!(await endOtherSessions(userId))) {
        // Without a stored login the server had already ended this session, and the app leaves Settings.
        toast.error(hasStoredAuthToken() ? UNCONFIRMED : ENDED_HERE, READABLE);
        return;
      }
      await signOut({ agreed: true });
      navigate('/');
    } catch {
      toast.error(UNCONFIRMED, READABLE);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-12 border-t border-border pt-8" aria-labelledby="devices-heading">
      <h2 id="devices-heading" className="mb-3 text-sm font-medium text-muted-foreground">Your devices</h2>
      <p className="mb-3 text-sm">
        Lost a phone, or used a shared computer? This logs you out on every device, this one included. Other devices can
        take up to an hour.
      </p>
      <Button type="button" variant="outline" className="h-10" onClick={logOut} disabled={busy}>
        {busy ? 'Logging out…' : 'Log out everywhere'}
      </Button>
    </section>
  );
}
