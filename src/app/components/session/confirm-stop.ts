/**
 * @file confirm-stop.ts
 * @description P1783: copy and open-state for the question a shared Stop asks first.
 * The dialog itself is confirm-stop-dialog.tsx.
 *
 * Founder (2026-12-04, after the first test): the question is only for a Stop that ends it for
 * someone else. Alone in the transcript (or with an agent, which never takes a seat) Stop stops
 * at once. If who-else-is-there cannot be read, it asks: the safe side.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { countOthersInTranscript } from '@/app/data/transcribe-capture-status';

export const STOP_CONFIRM_COPY = copyOf(() => ({
  question: t`This stops the transcription for everyone. Stop?`, // founder-approved, 2026-12-04
  cancel: t`Cancel`,
  stop: t`Stop`,
  busy: t`Stopping…`,
  failed: t`Could not stop the transcription. Try again.`,
} as const));

/** Runs a stop; a rejection says so and leaves the transcript running. */
export async function runStop(onStop: () => unknown): Promise<void> {
  try {
    await onStop();
  } catch (err) {
    console.error('[stop-confirm] stop failed:', err);
    toast.error(STOP_CONFIRM_COPY.failed);
  }
}

/** `ask` is the Stop press: stops at once when alone, else opens the question.
 *  The question closes by itself when the transcript stops some other way. */
export function useStopQuestion(onStop: (() => unknown) | undefined) {
  const { phase, roomId, memberId } = useRoomCapture();
  const [open, setOpen] = useState(false);
  // While asking the server who else is there, the Stop control reads as busy and a second press does nothing.
  const [checking, setChecking] = useState(false);
  const checkingRef = useRef(false);
  // The phase as it is now, read after the await: the transcript may have stopped some other way meanwhile.
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const ask = useCallback(async () => {
    if (checkingRef.current || !onStop) return;
    checkingRef.current = true;
    setChecking(true);
    try {
      const others = roomId && memberId ? await countOthersInTranscript(roomId, memberId) : null;
      if (phaseRef.current === 'idle') return;   // already stopped: nothing to stop or ask
      if (others === 0) await runStop(onStop);
      else setOpen(true);
    } finally {
      checkingRef.current = false;
      setChecking(false);
    }
  }, [onStop, roomId, memberId]);

  useEffect(() => {
    if (open && phase === 'idle') setOpen(false);
  }, [open, phase]);

  return { open, setOpen, ask, checking };
}
