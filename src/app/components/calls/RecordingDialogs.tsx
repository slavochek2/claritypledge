/**
 * @file RecordingDialogs.tsx
 * @description P1799 (founder, 2026-12-08): the two questions of studio recording.
 * - Start (2026-12-10, as Meet): the Record panel's Start recording asks "Make sure everyone is ready" with Cancel / Start.
 *   "Also transcribe" sits in the panel (CallRecordPanel.tsx).
 * - Stop: anyone stops it for everyone behind one confirm. While transcription runs it also asks "Also stop
 *   transcribing?", unticked (default: keep transcribing). Stopping transcription never stops the recording.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useId, useRef, useState } from 'react';
import { askBeforeSignOut } from '@/app/data/before-sign-out';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { RECORDING_COPY } from './recording-copy';

function useBusy(): [boolean, (fn: () => Promise<unknown>) => Promise<void>] {
  const [busy, setBusy] = useState(false);
  const ref = useRef(false);
  const run = async (fn: () => Promise<unknown>) => {
    if (ref.current) return;
    ref.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      ref.current = false;
      setBusy(false);
    }
  };
  return [busy, run];
}

/** A question that runs one action: not closable while it runs, and a failure shown is forgotten on close. */
function useFailableAction(onOpenChange: (open: boolean) => void) {
  const [busy, run] = useBusy();
  const [failed, setFailed] = useState(false);
  const close = (next: boolean) => {
    if (busy) return;
    setFailed(false);
    onOpenChange(next);
  };
  return { busy, run, failed, setFailed, close };
}

/** spec 2026-12-08 (a), 2026-12-10: the Record panel's Start recording asks "Make sure everyone is ready" (Cancel / Start);
 *  the recording starts on Start. "Also transcribe" is the panel's, not this question's. A start that failed keeps the
 *  question open and says so (review r2). */
export function ReadyToRecordDialog({ open, onOpenChange, onStart }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** True once the recording started; false or a throw keeps the dialog open with a message. */
  onStart: () => Promise<boolean>;
}) {
  useLanguage();
  const { busy, run, failed, setFailed, close } = useFailableAction(onOpenChange);
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md" data-testid="record-start-dialog">
        <DialogHeader>
          <DialogTitle>{RECORDING_COPY.readyTitle}</DialogTitle>
        </DialogHeader>
        <DialogDescription>{RECORDING_COPY.readyBody}</DialogDescription>
        {failed && <p className="text-sm text-destructive" role="alert" data-testid="record-start-failed">{RECORDING_COPY.startFailed}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={() => close(false)} data-testid="record-start-cancel">{RECORDING_COPY.cancel}</Button>
          <Button
            disabled={busy}
            data-testid="record-start-confirm"
            onClick={() => void run(async () => {
              const ok = await onStart().catch(() => false);
              setFailed(!ok);
              if (ok) onOpenChange(false);
            })}
          >
            {busy ? RECORDING_COPY.starting : RECORDING_COPY.start}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function StopRecordingDialog({ open, onOpenChange, transcribing, onStop }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  transcribing: boolean;
  onStop: (alsoStopTranscribing: boolean) => Promise<boolean>;
}) {
  useLanguage();
  const [alsoStop, setAlsoStop] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, run] = useBusy();
  const boxId = useId();
  // Asked afresh each time: a tick left by Cancel must not stop the transcription the next time.
  useEffect(() => {
    if (open) return;
    setAlsoStop(false);
    setFailed(false);
  }, [open]);
  const close = (next: boolean) => {
    if (busy) return;
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-sm" data-testid="record-stop-dialog" role="alertdialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">{RECORDING_COPY.stopQuestion}</DialogTitle>
        </DialogHeader>
        {transcribing && (
          <label htmlFor={boxId} className="flex min-h-10 items-center gap-3 text-sm">
            <Checkbox id={boxId} checked={alsoStop} disabled={busy} onCheckedChange={(v) => setAlsoStop(v === true)} data-testid="record-also-stop-transcribing" />
            {RECORDING_COPY.alsoStopTranscribing}
          </label>
        )}
        {failed && <p className="text-sm text-destructive" role="alert" data-testid="record-stop-failed">{RECORDING_COPY.stopFailed}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={() => close(false)} data-testid="record-stop-cancel" autoFocus>{RECORDING_COPY.cancel}</Button>
          <Button
            disabled={busy}
            data-testid="record-stop-confirm"
            onClick={() => void run(async () => {
              // Review r3: a stop the server never heard keeps the question open and says so (Stop again retries).
              const told = await onStop(transcribing && alsoStop).catch(() => false);
              setFailed(!told);
              if (!told) return;
              onOpenChange(false);
            })}
          >
            {busy ? RECORDING_COPY.stopping : RECORDING_COPY.stop}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** spec 2026-12-08 (b): joining a call that is already recording asks first, with Join / Leave. On a phone it adds that
 *  the phone itself is not recorded. Closing the dialog any other way counts as Leave. */
export function RecordingJoinNotice({ ask, onPhone, held = false, onAnswer }: {
  ask: { transcribed: boolean } | null;
  onPhone: boolean;
  held?: boolean;
  onAnswer: (join: boolean) => void;
}) {
  useLanguage();
  const note = onPhone ? RECORDING_COPY.phoneNotRecorded : held ? RECORDING_COPY.notRecordedHere : null;
  return (
    <Dialog open={ask !== null} onOpenChange={(next) => { if (!next) onAnswer(false); }}>
      <DialogContent className="sm:max-w-sm" data-testid="record-join-notice" {...(note ? {} : { 'aria-describedby': undefined })}>
        <DialogHeader>
          <DialogTitle>{RECORDING_COPY.beingRecorded(ask?.transcribed ?? false)}</DialogTitle>
        </DialogHeader>
        {note && <DialogDescription>{note}</DialogDescription>}
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => onAnswer(false)} data-testid="record-join-leave">{RECORDING_COPY.leave}</Button>
          <Button onClick={() => onAnswer(true)} data-testid="record-join-join">{RECORDING_COPY.join}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Part 1 (review r2, GLM 1 and Gemini 4): on a phone or tablet the Record control says recording is not available here. */
export function RecordingUnavailableDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  useLanguage();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm" data-testid="record-unavailable" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{RECORDING_COPY.phoneUnavailable}</DialogTitle>
        </DialogHeader>
        <DialogFooter>
          <Button onClick={() => onOpenChange(false)} data-testid="record-unavailable-ok">{RECORDING_COPY.gotIt}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** spec §6: a sign-out from this tab while recorded video is still uploading asks first. Keep uploading is the default:
 *  closing the dialog any other way keeps the person signed in. */
export function RecordingSignOutQuestion({ pending, unsaved = false }: { pending: boolean; unsaved?: boolean }) {
  useLanguage();
  const [ask, setAsk] = useState<((yes: boolean) => void) | null>(null);
  const pendingRef = useRef(pending);
  pendingRef.current = pending;
  useEffect(() => askBeforeSignOut(() => {
    if (!pendingRef.current) return Promise.resolve(true);
    return new Promise<boolean>((resolve) => setAsk(() => resolve));
  }), []);
  const answer = (yes: boolean) => {
    ask?.(yes);
    setAsk(null);
  };
  useEffect(() => () => ask?.(false), [ask]);
  return (
    <Dialog open={ask !== null} onOpenChange={(next) => { if (!next) answer(false); }}>
      <DialogContent className="sm:max-w-sm" data-testid="record-sign-out-question">
        <DialogHeader>
          <DialogTitle>{RECORDING_COPY.signOutTitle}</DialogTitle>
        </DialogHeader>
        <DialogDescription>{unsaved ? RECORDING_COPY.signOutBodyUnsaved : RECORDING_COPY.signOutBody}</DialogDescription>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => answer(true)} data-testid="record-sign-out-yes">{RECORDING_COPY.signOutAnyway}</Button>
          <Button onClick={() => answer(false)} data-testid="record-sign-out-keep">{RECORDING_COPY.keepSending}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** P1799 review r1: the starter's Delete on the call line, behind one confirm. A failed delete keeps the dialog open
 *  and says so; the list re-reads after a delete that worked. */
export function DeleteRecordingDialog({ open, onOpenChange, onDelete }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDelete: () => Promise<boolean>;
}) {
  useLanguage();
  const { busy, run, failed, setFailed, close } = useFailableAction(onOpenChange);
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-sm" data-testid="record-delete-dialog" role="alertdialog">
        <DialogHeader>
          <DialogTitle>{RECORDING_COPY.deleteQuestion}</DialogTitle>
        </DialogHeader>
        <DialogDescription>{RECORDING_COPY.deleteBody}</DialogDescription>
        {failed && <p className="text-sm text-destructive" role="alert" data-testid="record-delete-failed">{RECORDING_COPY.deleteFailed}</p>}
        <DialogFooter className="gap-2">
          <Button variant="outline" disabled={busy} onClick={() => close(false)} data-testid="record-delete-cancel" autoFocus>{RECORDING_COPY.cancel}</Button>
          <Button
            variant="destructive"
            disabled={busy}
            data-testid="record-delete-confirm"
            onClick={() => void run(async () => {
              const ok = await onDelete().catch(() => false);
              setFailed(!ok);
              if (ok) onOpenChange(false);
            })}
          >
            {busy ? RECORDING_COPY.deleting : RECORDING_COPY.deleteConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
