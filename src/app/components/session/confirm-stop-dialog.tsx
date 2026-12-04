/**
 * @file confirm-stop-dialog.tsx
 * @description P1783: every Stop that ends a transcript for everyone asks first (founder, 2026-12-04).
 * Alone in the transcript there is no question (useStopQuestion stops at once). Focus starts on Cancel; Escape or Cancel leaves it running.
 * Stop disables both buttons and reads "Stopping…" until the stop is done. A failed stop closes
 * the question, says so, and the transcript keeps running. Open state: useStopQuestion().
 */
import { useRef, useState } from 'react';
import { Dialog, DialogContent, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { runStop, STOP_CONFIRM_COPY } from './confirm-stop';

/** `onStop` may return a promise; its rejection is the failure path. */
export function ConfirmStopDialog({ open, onOpenChange, onStop }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStop: () => unknown;
}) {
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

  const guard = (e: Event) => { if (busyRef.current) e.preventDefault(); };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busyRef.current) onOpenChange(next); }}>
      {/* No CLOSE animation, as in shared/confirm-dialog.tsx: a close in a hidden tab (stopped by someone else, or a
          stop finishing after a tab switch) otherwise never unmounts and leaves the page unclickable. */}
      <DialogContent
        hideCloseButton
        className="w-[calc(100%-2rem)] max-w-sm rounded-xl shadow-xl sm:rounded-xl data-[state=closed]:!animate-none"
        overlayClassName="data-[state=closed]:!animate-none"
        data-testid="stop-confirm-dialog"
        // An alert dialog: it asks before something that cannot be undone. The call screen's Escape also stands
        // down for exactly this role, so Escape cancels the question without minimising the call.
        role="alertdialog"
        aria-modal="true"
        aria-describedby={undefined}
        onEscapeKeyDown={guard}
        onPointerDownOutside={guard}
      >
        <DialogTitle className="text-base font-medium leading-snug">{STOP_CONFIRM_COPY.question}</DialogTitle>
        {/* Design system rules 3 and 7: Cancel is a ghost; on a phone the actions stack, Stop first (DialogFooter). */}
        <DialogFooter>
          <Button type="button" variant="ghost" className="min-h-11" autoFocus disabled={busy} onClick={() => onOpenChange(false)} data-testid="stop-confirm-cancel">
            {STOP_CONFIRM_COPY.cancel}
          </Button>
          <Button type="button" className="min-h-11" disabled={busy} onClick={() => void confirm()} data-testid="stop-confirm-stop">
            {busy ? STOP_CONFIRM_COPY.busy : STOP_CONFIRM_COPY.stop}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
