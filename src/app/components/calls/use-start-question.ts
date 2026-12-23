/**
 * @file use-start-question.ts
 * @description P1857 round 12, D128: whoever would start AI transcription is asked first, as with video recording. A press
 * that joins what somebody in the call already transcribes is not asked. The question belongs to one call: when
 * transcription starts there meanwhile, or the call ends, it goes, and neither starts nor opens anything.
 */
import { useCallback, useState } from 'react';

export interface StartQuestion {
  open: boolean;
  cancel: () => void;
  confirm: () => void;
}

/** `canAsk`: the call is up and nobody in it transcribes. `call`: which call this is. `joined`: your last press joined what
 *  somebody else had started, so you have not confirmed a start of your own: trying again asks where it would be one. */
export function useStartQuestion({ start, joined, canAsk, call }: { start: () => void; joined: boolean; canAsk: boolean; call: string }) {
  const [asked, setAsked] = useState<{ call: string; then?: () => void } | null>(null);
  const open = asked !== null && canAsk && asked.call === call;
  // Set while rendering, so a question that went does not come back once nobody transcribes again.
  if (asked && !open) setAsked(null);
  /** `then`: what the press leads to once it starts (Your Mirror, More closing); never after Cancel. */
  const askStart = useCallback((then?: () => void) => {
    if (canAsk) { setAsked({ call, then }); return; }
    start();
    then?.();
  }, [canAsk, call, start]);
  const cancel = useCallback(() => setAsked(null), []);
  const confirm = () => {
    if (!open) return;
    setAsked(null);
    start();
    asked.then?.();
  };
  const question: StartQuestion = { open, cancel, confirm };
  const tryAgain = useCallback(() => { if (joined) askStart(); else start(); }, [joined, askStart, start]);
  return { question, askStart, tryAgain };
}
