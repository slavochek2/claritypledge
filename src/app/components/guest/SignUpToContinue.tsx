/**
 * @file SignUpToContinue.tsx
 * @description P1809 D4: what a held account sees instead of any page outside its meeting.
 */
import { Trans } from '@lingui/react/macro';
import { Link, useLocation } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { heldReturnPath } from '@/app/data/guest-scope';
import { HeldSignUpPanel } from './HeldSignUpPanel';

export function SignUpToContinue() {
  const back = heldReturnPath();
  const { pathname, search } = useLocation();
  return (
    <div className="mx-auto w-full max-w-sm px-4 py-4">
      <section className="flex min-h-[50vh] flex-col items-center justify-center gap-5 text-center" data-testid="sign-up-to-continue">
        <h1 className="text-2xl font-bold text-foreground"><Trans>Sign up to continue</Trans></h1>
        <HeldSignUpPanel signInFirst signInTo={pathname + search} />
        {back !== '/feed' && (
          <Button asChild variant="outline" size="lg" className="w-full" data-testid="held-back-to-meeting">
            <Link to={back}><Trans>Back</Trans></Link>
          </Button>
        )}
      </section>
    </div>
  );
}
