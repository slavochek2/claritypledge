/**
 * @file confirm-stop-dialog.tsx
 * @description P1783: every Stop that ends a transcript for everyone asks first (founder, 2026-12-04).
 * Alone in the transcript there is no question (useStopQuestion stops at once). It is the app's shared
 * ConfirmDialog as an alert dialog: focus starts on Cancel; Escape or Cancel leaves it running; Stop reads
 * "Stopping…" and holds the question until the stop is done. Open state: useStopQuestion().
 */
import { useLanguage } from '@/i18n/use-language';
import { useRef, useState } from 'react';
import { ConfirmDialog } from '@/app/components/shared/confirm-dialog';
import { runStop, STOP_CONFIRM_COPY } from './confirm-stop';

const TEST_IDS = { dialog: 'stop-confirm-dialog', cancel: 'stop-confirm-cancel', confirm: 'stop-confirm-stop' };

/** `onStop` may return a promise; its rejection is the failure path. */
export function ConfirmStopDialog({ open, onOpenChange, onStop }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStop: () => unknown;
}) {
  useLanguage();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const confirm = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await runStop(onStop);
    } finally {
      busyRef.current = false;
      setBusy(false);
      onOpenChange(false);
    }
  };

  return (
    <ConfirmDialog
      open={open}
      // Review (Gemini 1, Opus): isLoading reaches the dialog one render late; the ref holds it from the same tick as the
      // press, so an Escape at that instant cannot close the question while the stop runs.
      onOpenChange={(next) => { if (!busyRef.current) onOpenChange(next); }}
      title={STOP_CONFIRM_COPY.question}
      cancelLabel={STOP_CONFIRM_COPY.cancel}
      confirmLabel={STOP_CONFIRM_COPY.stop}
      loadingLabel={STOP_CONFIRM_COPY.busy}
      variant="default"
      onConfirm={() => void confirm()}
      isLoading={busy}
      alert
      testIds={TEST_IDS}
    />
  );
}
