/**
 * @file use-mic-question.ts
 * @description P1857 D84: before the browser asks about the microphone, the page does, as Google Meet does. D105: the question
 * opens with the ask step or the waiting step, in the button's place; at the signed-out door it opens at the first press of
 * "Ask to join", and its answer lets that press go on. Once per visit. After it nothing asks without a press: a refusal
 * turns the microphone off, and pressing it in the tile ("Allow microphone") asks the browser then.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { micPermission, type MicPermission } from '@/lib/calls/mic-permission';
import { wasRefused, type GuestPreview } from './use-guest-preview';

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

/** Which screen with the person's tile is up. */
export type MicStep = 'door' | 'ask' | 'wait' | null;

const stopAll = (s: MediaStream) => s.getTracks().forEach((t) => t.stop());

/** `none`: there is no microphone it could open. */
type Answer = 'yes' | 'refused' | 'none';

/** Brings up the browser's question and lets go of what it opened: only the answer is wanted. A camera that is missing or
 *  blocked leaves the microphone alone; that second question comes only while the press is still `wanted`. */
async function askBrowser(withCamera: boolean, wanted: () => boolean): Promise<Answer> {
  const open = async (video: boolean) => stopAll(await navigator.mediaDevices.getUserMedia(video ? { audio: true, video: true } : { audio: true }));
  if (withCamera) {
    try {
      await open(true);
      return 'yes';
    } catch {
      if (!wanted()) return 'refused';
    }
  }
  try {
    await open(false);
    return 'yes';
  } catch (e) {
    return wasRefused(e) ? 'refused' : 'none';
  }
}

/** `afterAnswer` runs when Allow or "Continue without" answers a question no press is waiting behind (P1955: on the ask step the answer
 *  asks to join). The tile's own microphone answers the question too, but asks nobody anything else. */
export function useMicQuestion(preview: GuestPreview, step: MicStep, afterAnswer?: { current: (() => void) | null }) {
  const { setMic, hintMic, micAllowed: allowed, knowMic, onMicPermission, stopAll: stopCamera, micHint, micOn, micLive, retryMic } = preview;
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const answered = useRef(false);
  const goOn = useRef<((on: boolean) => void) | null>(null);
  /** Which press of Allow is waiting for the browser; "Continue without" ends it. */
  const turn = useRef(0);

  const end = useCallback((on: boolean) => {
    turn.current += 1;
    setAsking(false);
    setOpen(false);
    goOn.current?.(on);
    goOn.current = null;
  }, []);
  const answer = useCallback(() => {
    answered.current = true;
    end(true);
  }, [end]);
  const settle = useCallback(() => {
    const pressed = goOn.current !== null;
    answer();
    if (!pressed) afterAnswer?.current?.();
  }, [answer, afterAnswer]);
  const drop = useCallback(() => end(false), [end]);
  useEffect(() => drop, [drop]); // so does leaving the page
  // The door went while a guest's press waited behind the question (signed in from another tab): that press is over.
  useEffect(() => {
    if (step !== 'door' && goOn.current) drop();
  }, [step, drop]);

  /** One press that asks the browser. A yes turns the microphone on: that is what was pressed. Null: it is no longer wanted. */
  const ask = useCallback(async (withCamera: boolean): Promise<MicPermission | null> => {
    const mine = (turn.current += 1);
    const wanted = () => mine === turn.current;
    setAsking(withCamera);
    const said = await askBrowser(withCamera, wanted);
    if (!wanted()) return null;
    let now: MicPermission = said === 'yes' ? 'granted' : await micPermission();
    if (!wanted()) return null;
    // Refused though the site is allowed: the computer itself blocks it.
    if (said === 'refused' && now === 'granted') now = 'denied';
    setAsking(false);
    knowMic(now);
    setMic(said === 'yes');
    hintMic(now === 'denied' ? 'allow-mic' : null);
    return now;
  }, [knowMic, setMic, hintMic]);

  const allow = useCallback(async () => {
    if (await ask(true)) settle();
  }, [settle, ask]);

  const without = useCallback(() => {
    setMic(false);
    stopCamera();
    settle();
  }, [setMic, stopCamera, settle]);

  // After the question, and while they wait (the host's press lets them in, and that brings up no question), the tile's
  // microphone is off where the browser would ask, and a press there asks: a page opened again with the question never
  // answered, a yes for one time only that ran out, a reset. (Until that is read, the join itself does not ask either:
  // `micAllowed` is false.)
  const heard = useCallback((now: MicPermission) => {
    knowMic(now);
    if (now === 'ask' && answered.current) setMic(false);
  }, [knowMic, setMic]);
  useEffect(() => {
    onMicPermission.current = heard;
    return () => { onMicPermission.current = null; };
  }, [onMicPermission, heard]);

  const hint = useRef(micHint);
  hint.current = micHint;
  useEffect(() => {
    if (!step) return;
    let live = true;
    void micPermission().then((now) => {
      if (!live || allowed.current) return; // a yes got by a press here stands, also in a browser that still answers "not asked"
      heard(now);
      if (step === 'door' || answered.current) return;
      if (now !== 'ask') {
        answered.current = step === 'wait';
        return;
      }
      setMic(false); // let in before the answer: off, and nothing asks
      if (!hint.current) setOpen(true);
    });
    return () => { live = false; };
  }, [step, heard, setMic, allowed]);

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
    if (now === 'ask' && !micHint && !allowed.current) {
      setOpen(true);
      return held;
    }
    if (!allowed.current) knowMic(now);
    answered.current ||= allowed.current; // a yes that ends later turns the microphone off; no question comes after the press
    goOn.current = null;
    return true;
  }, [micHint, allowed, knowMic]);

  /** The tile's microphone. Where the browser was not asked, or said no, the press asks it. */
  const toggleMic = useCallback(() => {
    if (micLive) return setMic(false);
    if (micHint && micHint !== 'allow-mic') return; // there is none
    if (allowed.current) return micOn ? retryMic() : setMic(true);
    void ask(false).then((now) => {
      if (now && now !== 'ask') answer(); // it answered the page's own question as well
    });
  }, [micLive, micHint, micOn, retryMic, setMic, allowed, ask, answer]);

  const question: MicQuestion = { open, asking, allow: () => void allow(), without, drop };
  return { question, before, toggleMic };
}
