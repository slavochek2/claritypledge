/**
 * @file use-mic-question.ts
 * @description P1857 D84: before the browser asks about the microphone, the page does, as Google Meet does. The first press of
 * "Ask to join" while the browser has not been asked opens one question in the button's place; its answer lets that press go
 * on. Once per visit, for both "Ask to join" buttons. After it nothing asks without a press: a refusal turns the microphone
 * off, and turning it on again in the tile asks the browser then.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { micPermission, type MicPermission } from '@/lib/calls/mic-permission';
import { HINT_BLOCKED } from './guest-waiting-copy';
import type { GuestPreview } from './use-guest-preview';

export interface MicQuestion {
  open: boolean;
  /** The browser's own question is up. */
  asking: boolean;
  /** "Allow microphone and camera". */
  allow: () => void;
  /** "Continue without": both off. */
  without: () => void;
  /** The person went back: the press that opened it goes nowhere, whatever the browser's own question is answered. */
  drop: () => void;
}

const stopAll = (s: MediaStream) => s.getTracks().forEach((t) => t.stop());

/** Brings up the browser's question and lets go of what it opened: only the answer is wanted. A camera that is missing or
 *  blocked leaves the microphone alone; that second question comes only while the press is still `wanted`. */
async function askBrowser(withCamera: boolean, wanted: () => boolean): Promise<boolean> {
  const open = async (video: boolean) => stopAll(await navigator.mediaDevices.getUserMedia(video ? { audio: true, video: true } : { audio: true }));
  if (withCamera) {
    try {
      await open(true);
      return true;
    } catch {
      if (!wanted()) return false;
    }
  }
  try {
    await open(false);
    return true;
  } catch {
    return false;
  }
}

/** `waiting`: the person has asked to join and waits for the host. */
export function useMicQuestion(preview: GuestPreview, waiting: boolean) {
  const { setMic, hintMic, micAllowed: allowed, onMicPermission, stopAll: stopCamera, micHint, toggleMic: toggle } = preview;
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const answered = useRef(false);
  const goOn = useRef<((on: boolean) => void) | null>(null);
  /** Which press of Allow is waiting for the browser; "Continue without" ends it. */
  const turn = useRef(0);

  const answer = useCallback(() => {
    answered.current = true;
    turn.current += 1;
    setAsking(false);
    setOpen(false);
    goOn.current?.(true);
    goOn.current = null;
  }, []);

  const drop = useCallback(() => {
    turn.current += 1;
    setAsking(false);
    setOpen(false);
    goOn.current?.(false);
    goOn.current = null;
  }, []);
  useEffect(() => drop, [drop]); // so does leaving the page

  const refused = useCallback(async () => {
    setMic(false);
    if ((await micPermission()) === 'denied') hintMic(HINT_BLOCKED);
  }, [setMic, hintMic]);

  const allow = useCallback(async () => {
    const mine = (turn.current += 1);
    setAsking(true);
    const yes = await askBrowser(true, () => mine === turn.current);
    if (mine !== turn.current) return;
    allowed.current = yes;
    if (!yes) await refused();
    if (mine === turn.current) answer();
  }, [answer, refused, allowed]);

  const without = useCallback(() => {
    setMic(false);
    stopCamera();
    answer();
  }, [setMic, stopCamera, answer]);

  // After the question, and while they wait (the host's press lets them in, and that brings up no question), the tile's
  // microphone is off where the browser would ask, and a press there asks: a page opened again with the question never
  // answered, a yes for one time only that ran out, a reset. (Until that is read, the join itself does not ask either:
  // `micAllowed` is false.)
  const heard = useCallback((now: MicPermission) => {
    allowed.current = now === 'granted';
    if (now === 'ask' && answered.current) setMic(false);
  }, [allowed, setMic]);
  useEffect(() => {
    onMicPermission.current = heard;
    return () => { onMicPermission.current = null; };
  }, [onMicPermission, heard]);
  useEffect(() => {
    if (!waiting || answered.current) return;
    let live = true;
    void micPermission().then((now) => {
      if (!live || answered.current) return;
      answered.current = true;
      heard(now);
    });
    return () => { live = false; };
  }, [waiting, heard]);

  /** Resolves when the press may go on: at once, or with the answer. False: the question of an earlier press is still open, or
   *  the person went back. */
  const before = useCallback(async (): Promise<boolean> => {
    if (goOn.current) return false;
    if (answered.current) return true;
    let go: (on: boolean) => void = () => undefined;
    const held = new Promise<boolean>((resolve) => { go = resolve; });
    goOn.current = go;
    const now = await micPermission();
    if (goOn.current !== go) return false;
    if (now === 'ask' && !micHint) {
      setOpen(true);
      return held;
    }
    allowed.current = now === 'granted';
    answered.current ||= allowed.current; // a yes that ends later turns the microphone off; no question comes after the press
    goOn.current = null;
    return true;
  }, [micHint, allowed]);

  /** The tile's microphone. Off to on, after a question that did not end in yes: the browser asks now, at the press. */
  const toggleMic = useCallback(() => {
    if (preview.micOn || micHint || !answered.current || allowed.current) return toggle();
    const mine = (turn.current += 1);
    void askBrowser(false, () => true).then((yes) => {
      if (mine !== turn.current) return;
      allowed.current = yes;
      if (yes) setMic(true);
      else void refused();
    });
  }, [preview.micOn, micHint, toggle, setMic, refused, allowed]);

  const question: MicQuestion = { open, asking, allow: () => void allow(), without, drop };
  return { question, before, toggleMic };
}
