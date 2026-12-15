/**
 * @file GuestWaitingScreen.tsx
 * @description P1825: what a guest sees while the host has not let them in yet, like Meet's lobby: their own tile with its toggles
 * (GuestTile), the waiting line with a spinner, and Cancel.
 */
import type { ReactNode } from 'react';
import { ClarityLoader } from '@/components/ui/clarity-loader';
import { Button } from '@/components/ui/button';
import { GUEST_WAITING_LINE } from './guest-waiting-copy';

export function GuestWaitingScreen({ tile, onCancel, busy, error }: { tile: ReactNode; onCancel: () => void; busy: boolean; error: ReactNode }) {
  return (
    <>
      {tile}
      <p role="status" className="flex items-center justify-center gap-2 text-base text-foreground">
        <ClarityLoader size="sm" />
        <span>{GUEST_WAITING_LINE}</span>
      </p>
      <Button size="lg" variant="outline" className="w-full" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
      {error}
    </>
  );
}
