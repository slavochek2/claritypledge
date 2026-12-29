/**
 * @file arrival-loader.tsx
 * @description P1955: the page loader, dark on the way into a meeting or to the page behind the "call me back" email (meeting-arrival.ts), over the site header of the sign-in pages.
 * Everywhere else it is ClarityPageLoader as it was. ArrivalGround is that dark ground, for the one page on the way that asks something.
 */
import { useState, type ReactNode } from 'react';
import { leadsToDarkPage } from '@/lib/meeting-arrival';
import { useDarkGround } from '@/lib/use-dark-ground';
import { ClarityPageLoader } from './clarity-loader';

export function ArrivalGround({ children }: { children: ReactNode }) {
  // Read once: the sign-in pages take the token, and with it the destination, out of the address while they wait.
  const [dark] = useState(() => leadsToDarkPage(window.location));
  useDarkGround(dark);
  if (!dark) return <>{children}</>;
  return (
    // The site header stands at z-50. neutral-900 is the meeting page's own ground (meeting-dark.ts).
    <div className="dark fixed inset-0 z-[60] overflow-y-auto bg-neutral-900 text-white" data-testid="arrival-dark">
      {children}
    </div>
  );
}

export function ArrivalLoader() {
  return <ArrivalGround><ClarityPageLoader /></ArrivalGround>;
}
