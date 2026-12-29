/**
 * @file GuestWaitingScreen.tsx
 * @description P1825: what a guest sees while the host has not let them in yet, like Meet's lobby: their own tile with its toggles
 * (GuestTile), the waiting line with a spinner, and Cancel.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { DOOR_COPY } from './door-copy';
import { DARK_SECONDARY } from './meeting-dark';
import { GUEST_WAITING_LINE } from './guest-waiting-copy';

/** P1857 D49: the inviter's name above the tile (the ask step's sentence), a plain neutral spinner beside the waiting line
 *  (no logo), Cancel blue-bordered on dark. */
export function GuestWaitingScreen({ host, tile, question, onCancel, busy, error }: { host: string; tile: ReactNode; /** D105: the microphone question, on a page opened while waiting. */ question?: ReactNode; onCancel: () => void; busy: boolean; error: ReactNode }) {
  useLanguage();
  return (
    <>
      <h1 className="max-w-full break-words text-xl font-semibold">{DOOR_COPY.invited(host)}</h1>
      {tile}
      {question}
      <p role="status" className="flex items-center justify-center gap-2 text-base">
        <span aria-hidden="true" data-testid="guest-waiting-spinner" className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-neutral-500 border-t-white motion-reduce:animate-none" />
        <span>{GUEST_WAITING_LINE}</span>
      </p>
      <Button size="lg" variant="outline" className={`w-full ${DARK_SECONDARY}`} onClick={onCancel} disabled={busy}>
        <Trans>Cancel</Trans>
      </Button>
      {error}
    </>
  );
}
