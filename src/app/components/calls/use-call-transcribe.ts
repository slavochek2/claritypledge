/**
 * @file use-call-transcribe.ts
 * @description P1711 (founder, 2026-11-26): the call screen's Transcribe control and its "{name} is transcribing · Join"
 * line. Starting (or joining) goes through the chat's own transcribe action, which ChatTranscribeAction hands up once its
 * code has loaded, so the seen check is the chat's. Whoever would start it is asked first (P1857 D128, use-start-question.ts).
 * Stopping is the recording line's Stop.
 */
import { useCallback, useEffect, useState } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { capturingInChat, startingInChat } from '@/app/contexts/capture-in-chat';
import type { TranscribeAction } from './CallControls';
import type { ScreenModel } from './call-screen-model';
import { useStartQuestion, type StartQuestion } from './use-start-question';
import { useStoppedHere } from '@/app/contexts/my-stops';
import { noteJoinedByHand, useJoiningByItself } from '@/app/contexts/call-auto-transcribe';
import { recorderInCall } from '@/app/contexts/who-transcribes';

export interface CallTranscribe {
  /** The control, once the chat's action has arrived; absent before then. */
  transcribe: TranscribeAction | undefined;
  /** Who is transcribing the call's chat, when it is someone else and this person is not recording it yet. */
  otherName: string | null;
  /** Join by hand. P1857 D85: none while you are muted (unmuting joins), nor while the automatic join is about to run or
   *  running; it is there once that failed, or where joining is not automatic. */
  onJoin: (() => void) | undefined;
  /** Where ChatTranscribeAction hands the chat's action up. */
  onAction: (ask: (() => void) | undefined) => void;
  /** D128: "Start AI transcription for everyone?" (StartTranscribingDialog.tsx). */
  question: StartQuestion;
}

/** The room somebody else transcribes this call in, and who started it; null once you are in it, or have just stopped it. */
function othersRoom(live: CallContextValue['live'], inCall: boolean, on: boolean, stoppedHere: boolean): { roomId: string; by: string } | null {
  if (!live || !inCall || live.iAmRecording || on || stoppedHere) return null;
  return { roomId: live.roomId, by: live.starterName };
}

/** Somebody else in this call transcribes it, rather than a chat member outside it. Reconnecting, the people are not known:
 *  whoever records counts as in the call. */
function someoneHere(theirs: { roomId: string } | null, live: CallContextValue['live'], call: CallContextValue['call']): boolean {
  if (!theirs || !live) return false;
  const others = call.tiles.filter((t) => !t.isLocal).map((t) => ({ id: t.identity, name: t.name }));
  return call.status === 'reconnecting' || recorderInCall(live, others) !== undefined;
}

/** D128: a press would start it for the whole call: the call is up, and neither you nor anybody else in it transcribes. */
function wouldStartIt(there: boolean, status: CallContextValue['call']['status'], mine: boolean, elsewhere: boolean): boolean {
  return there && status !== 'leaving' && !mine && !elsewhere;
}

/** The press that starts, or joins what somebody else started; the label then names them (D33). */
function useStart(ask: (() => void) | undefined, theirs: { roomId: string; by: string } | null) {
  const roomId = theirs?.roomId;
  const by = theirs?.by;
  return useCallback(() => {
    if (roomId && by) noteJoinedByHand(roomId, by);
    ask?.();
  }, [ask, roomId, by]);
}

/** A press that is not even taken (the microphone never asked for) counts as failed after this. */
const NOT_TAKEN_MS = 10_000;

/** P1857 D114: whether your last press started it, for Your Mirror, which the press opened. `joins`: a press now joins what
 *  somebody else in the call started; `joined` says the last one did, so nobody was asked before it (D128). */
function usePressOutcome(begin: () => void, on: boolean, starting: boolean, joins: boolean) {
  const [joined, setJoined] = useState(false);
  const [press, setPress] = useState<'none' | 'asked' | 'starting' | 'failed'>('none');
  // Set while rendering, so the view never shows one frame of the state before.
  if (press !== 'none' && on) setPress('none');
  else if (press === 'asked' && starting) setPress('starting');
  else if (press === 'starting' && !starting && !on) setPress('failed');
  useEffect(() => {
    if (press !== 'asked') return;
    const timer = setTimeout(() => setPress('failed'), NOT_TAKEN_MS);
    return () => clearTimeout(timer);
  }, [press]);
  const start = useCallback(() => { setPress('asked'); setJoined(joins); begin(); }, [begin, joins]);
  return { failed: press === 'failed', start, joined };
}

export function useCallTranscribe(ctx: CallContextValue, model: ScreenModel, inCall: boolean, callCount = 0): CallTranscribe {
  const capture = useRoomCapture();
  const [ask, setAsk] = useState<(() => void) | undefined>(undefined);
  const onAction = useCallback((next: (() => void) | undefined) => setAsk(() => next), []);
  const eventId = model.chat?.event?.id ?? null;
  const on = capturingInChat(capture, model.conversationId, eventId);
  const starting = startingInChat(capture, model.conversationId, eventId);
  const { roomId, endMyCapture } = capture;
  // A press of Stop (P1711 review round 122): the others in the call stop too. P1783: the promise reaches the
  // Stop question, which says when the stop failed.
  const stop = useCallback((): Promise<void> => (roomId ? endMyCapture(roomId, { stop: true }) : Promise.resolve()), [roomId, endMyCapture]);
  // Stopping needs only the capture, so someone already recording this chat keeps Stop while the chat's start action is
  // still downloading or failed to (review round 23, Codex 3); Start waits for that action.
  const live = ctx.live;
  const stoppedHere = useStoppedHere(live?.roomId);   // no Join for a transcript this person just stopped (my-stops.ts)
  const theirs = othersRoom(live, inCall, on, stoppedHere);
  const otherName = theirs?.by ?? null;
  // The chat's action notes the press itself, once it takes it, so a start that only begins after the call ended is still
  // stopped as it begins (use-call-end-notices). Noting it here too let a second tap during the seen check, which the
  // action ignores, replace the first press, and then nothing started (review round 20, Codex 1).
  const elsewhere = someoneHere(theirs, live, ctx.call);
  const { failed, start, joined } = usePressOutcome(useStart(ask, theirs), on, starting, elsewhere);
  const byItself = useJoiningByItself(live?.roomId ?? null);
  const { muted, status } = ctx.call;
  const there = inCall && Boolean(ask || on || starting);
  const canAsk = wouldStartIt(there, status, on || starting, elsewhere);
  const { question, askStart, tryAgain } = useStartQuestion({ start, joined, canAsk, call: `${model.conversationId}:${callCount}` });
  const transcribe = there ? { on, starting, held: muted && elsewhere, elsewhere, muted, failed, stopping: capture.stopping, start, askStart, tryAgain, stop } : undefined;
  const onJoin = theirs && !muted && !byItself ? transcribe && start : undefined;
  return { transcribe, otherName, onJoin, onAction, question };
}

/** Counts the calls this screen has seen: any move into joining is a new call, since the engine joins only from idle or
 *  failed, even when no leaving or idle render came between (review round 31, Gemini 1). Kept from the previous render, as
 *  React allows, so the new call's first render already carries the new count. */
export function useCallCount(status: CallContextValue['call']['status']): number {
  const [seen, setSeen] = useState({ status, count: 0 });
  if (seen.status !== status) {
    const count = status === 'joining' ? seen.count + 1 : seen.count;
    setSeen({ status, count });
    return count;
  }
  return seen.count;
}
