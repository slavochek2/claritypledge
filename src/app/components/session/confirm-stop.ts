/**
 * @file confirm-stop.ts
 * @description P1783: copy and open-state for the question every shared Stop asks first.
 * The dialog itself is confirm-stop-dialog.tsx.
 */
import { useCallback, useEffect, useState } from 'react';
import { useRoomCapture } from '@/app/contexts/room-capture-context';

export const STOP_CONFIRM_COPY = {
  question: 'This stops the transcription for everyone. Stop?', // founder-approved, 2026-12-04
  cancel: 'Cancel',
  stop: 'Stop',
  busy: 'Stopping…',
  failed: 'Could not stop the transcription. Try again.',
} as const;

/** Open state for the question. It closes by itself when the transcript stops some other way. */
export function useStopQuestion() {
  const { phase } = useRoomCapture();
  const [open, setOpen] = useState(false);
  const ask = useCallback(() => setOpen(true), []);
  useEffect(() => {
    if (open && phase === 'idle') setOpen(false);
  }, [open, phase]);
  return { open, setOpen, ask };
}
