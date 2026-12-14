/**
 * @file use-stop-asking.ts
 * @description P1799: the open state of the "stop for everyone?" question, tied to the recording it was asked about. When
 * that recording ends meanwhile the question goes with it, so its Stop can never end one somebody started since.
 */
import { useState } from 'react';
import type { CallRecording } from '@/app/contexts/use-call-recording';

export function useStopAsking(recording: CallRecording | undefined): [boolean, (open: boolean) => void] {
  const liveId = recording?.snapshot.live?.recordingId ?? null;
  const [askedFor, setAskedFor] = useState<string | null>(null);
  return [askedFor !== null && askedFor === liveId, (open) => setAskedFor(open ? liveId : null)];
}
