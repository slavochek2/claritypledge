/**
 * @file log-out-everywhere.tsx
 * @description P1912: the ordinary Log out ends this device's session only, so a lost phone needs this. The other sessions
 * go first: if the server does not confirm, the person stays signed in here and can press again.
 */
import { useLanguage } from '@/i18n/use-language';
import { follow } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { signOutAgreed } from '@/app/data/before-sign-out';
import { endOtherSessions } from '@/app/data/sign-out';
import { hasStoredAuthToken } from '@/auth/stored-session';
import { Button } from '@/components/ui/button';

let UNCONFIRMED = follow(() => t`We couldn't confirm it. You're still logged in here, and maybe on your other devices. Please try again. If it keeps failing, log out, log in and try once more.`, (words) => { UNCONFIRMED = words; });
let ENDED_HERE = follow(() => t`You're logged out here, but we couldn't confirm it for your other devices. Log in and press Log out everywhere again.`, (words) => { ENDED_HERE = words; });
/** The messages are too long for the app's usual 3 seconds. */
const READABLE = { duration: 10_000 };

export function LogOutEverywhere({ userId }: { userId: string }) {
  useLanguage();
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
      <h2 id="devices-heading" className="mb-3 text-sm font-medium text-muted-foreground"><Trans>Your devices</Trans></h2>
      <p className="mb-3 text-sm">
        <Trans>Lost a phone, or used a shared computer? This logs you out on every device, this one included. Other devices can
        take up to an hour.</Trans>
      </p>
      <Button type="button" variant="outline" className="h-10" onClick={logOut} disabled={busy}>
        {busy ? t`Logging out…` : t`Log out everywhere`}
      </Button>
    </section>
  );
}
