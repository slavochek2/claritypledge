/**
 * @file confirm-stop-dialog.tsx
 * @description P1783: every Stop that ends a transcript for everyone asks first (founder, 2026-12-04).
 * One rule, also when you are alone. Focus starts on Cancel; Escape or Cancel leaves it running.
 * Stop disables both buttons and reads "Stopping…" until the stop is done. A failed stop closes
 * the question, says so, and the transcript keeps running. Open state: useStopQuestion().
 */
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { STOP_CONFIRM_COPY } from './confirm-stop';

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
      await onStop();
    } catch (err) {
      console.error('[stop-confirm] stop failed:', err);
      toast.error(STOP_CONFIRM_COPY.failed);
    } finally {
      busyRef.current = false;
      setBusy(false);
      onOpenChange(false);
    }
  };

  const guard = (e: Event) => { if (busyRef.current) e.preventDefault(); };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busyRef.current) onOpenChange(next); }}>
      <DialogContent
        hideCloseButton
        className="max-w-[calc(100vw-2rem)] rounded-lg p-5 sm:max-w-sm"
        data-testid="stop-confirm-dialog"
        aria-describedby={undefined}
        onEscapeKeyDown={guard}
        onPointerDownOutside={guard}
      >
        <DialogTitle className="text-base font-medium leading-snug">{STOP_CONFIRM_COPY.question}</DialogTitle>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" className="min-h-10" autoFocus disabled={busy} onClick={() => onOpenChange(false)} data-testid="stop-confirm-cancel">
            {STOP_CONFIRM_COPY.cancel}
          </Button>
          <Button type="button" className="min-h-10" disabled={busy} onClick={() => void confirm()} data-testid="stop-confirm-stop">
            {busy ? STOP_CONFIRM_COPY.busy : STOP_CONFIRM_COPY.stop}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
