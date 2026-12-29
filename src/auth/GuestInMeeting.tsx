/**
 * @file GuestInMeeting.tsx
 * @description P1955: an emailed sign-in link opened in a browser whose guest session is in a meeting right now. Every tab shares one
 * login, so signing in here would take the guest out of that meeting and into another account. The link is not spent until they press.
 * No button leads back to the meeting: a second tab on its page would take the call over from the first.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { useState } from 'react';
import { DARK_SECONDARY } from '@/app/pages/meeting/meeting-dark';
import { leadsToDarkPage } from '@/lib/meeting-arrival';
import { ArrivalGround } from '@/components/ui/arrival-loader';
import { Button } from '@/components/ui/button';

export function GuestInMeeting({ onSignIn }: { onSignIn: () => void }) {
  useLanguage();
  const [dark] = useState(() => leadsToDarkPage(window.location)); // the ground's own answer (ArrivalGround)
  return (
    <ArrivalGround>
    <div className="min-h-screen flex items-center justify-center p-4" data-testid="guest-in-meeting">
      <div className="text-center space-y-6 max-w-md">
        <div className="space-y-2">
          {/* [FOUNDER DECISION at UAT: copy] the three texts of this screen */}
          <h1 className="text-3xl font-bold"><Trans>You&apos;re in a meeting as a guest</Trans></h1>
          <p className="text-lg text-muted-foreground">
            <Trans>To stay in it, go back to the meeting&apos;s tab. If you sign in now, you leave the meeting and have to ask to join again.</Trans>
          </p>
        </div>
        <Button size="lg" variant="outline" className={dark ? DARK_SECONDARY : undefined} onClick={onSignIn}>
          <Trans>Sign in and leave the meeting</Trans>
        </Button>
      </div>
    </div>
    </ArrivalGround>
  );
}
