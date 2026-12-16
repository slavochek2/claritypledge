/**
 * @file room-capture-live-run.ts
 * @description P1861: one run of the live text, from a recorder start to its stop. Split out of room-capture-context.tsx
 * (its size limit).
 *
 * The server needs to know, per microphone, that every live piece arrived and that the last one did. So the run:
 *   - gives each recorder start its own id, and sends it with every piece;
 *   - sends the run's FINAL piece (or, when the tail was too short for one, an end marker with no audio). That piece is
 *     cut inside the recorder's stop(), when Stop, a pause or a mute has already changed the flags every ordinary piece is
 *     checked against, so it has its own rule (mayFinish) instead of today's;
 *   - marks every piece sent after the run stopped as `closing` (recorded before the stop): evaluated when it is SENT,
 *     because a piece still queued at the stop is sent after it;
 *   - lets the pieces of a run that is no longer the current capture settle without changing anything in the new one.
 *
 * Pieces and the marker go through the one serial sender, so the order on the wire is the order they were cut in.
 */
import type { Dispatch, MutableRefObject } from 'react';
import { sendAudioSlice, sendRunEnd } from '@/app/data/transcribe-service';
import { SliceRefusedError, type MovedTo, type SliceDestination } from '@/app/data/transcribe-slice-destination';
import { callMutedHere } from '@/lib/audio/call-mute-signal';
import type { SlicePiece, SliceRecorder, createSerialSender } from '@/lib/audio/slice-recorder';
import type { CaptureAction } from './room-capture-core';
import type { MediaHandles } from './room-capture-handles';
import { callMuted } from './room-capture-mute';
import { stoppedFor, thenCheckUsage } from './room-capture-plan-limit';
import type { StoredCapture } from './room-capture-storage';

/** How long the "this device has finished" report waits for the final piece (or marker) to settle. */
export const LIVE_TAIL_WAIT_MS = 20_000;

export interface LiveRunDeps {
  roomId: string;
  gen: number;
  h: MediaHandles;
  makeSender: typeof createSerialSender;
  dispatch: Dispatch<CaptureAction>;
  setDestination: (told: SliceDestination) => void;
  refs: {
    gen: MutableRefObject<number>;
    paused: MutableRefObject<boolean>;
    stored: MutableRefObject<StoredCapture | null>;
    move: MutableRefObject<(moved: MovedTo) => Promise<void>>;
    hardStop: MutableRefObject<(reason: string) => void>;
  };
}

export interface LiveRun {
  runId: string;
  /** The recorder's slice callback: an ordinary piece keeps today's rule, the final one has its own. */
  onSlice: (wav: Uint8Array, sequence: number, piece?: SlicePiece) => void;
  /** The recorder's stop found no tail worth a slice: the end marker closes the run. */
  onEnd: (sequence: number, endMs: number) => void;
  /** Called once the recorder is installed in the handles. A recorder never attached (discarded on arrival) sends nothing. */
  attach: (recorder: SliceRecorder) => void;
}

const NO_AUDIO = new Uint8Array(0);

export function createLiveRun(deps: LiveRunDeps): LiveRun {
  const { roomId, gen, h, refs } = deps;
  const runId = crypto.randomUUID();
  const pieces = new Map<number, { endMs: number; last: boolean; marker: boolean; cutAt: number }>();
  let recorder: SliceRecorder | null = null;
  /** The final piece or marker was produced: the run is stopped. */
  let stopped = false;
  /** A stop that must send nothing more (sign-out, a refusal): what is queued is not sent and a request under way is cut. */
  const cancel = new AbortController();
  const abort = () => cancel.abort();
  let pending = 0;
  h.liveRuns.add(abort);
  let tailSequence = -1;
  let settleTail: () => void = () => {};

  const current = () => refs.gen.current === gen;
  const settle = (sequence: number) => {
    pending -= 1;
    if (stopped && pending <= 0) h.liveRuns.delete(abort);
    if (sequence === tailSequence) settleTail();
  };

  const queue = deps.makeSender(
    (wav, sequence) => {
      const piece = pieces.get(sequence);
      if (cancel.signal.aborted) return Promise.resolve(null);
      if (piece?.marker) return sendRunEnd(roomId, sequence, { runId, endMs: piece.endMs, cutAt: piece.cutAt }, cancel.signal).then(() => null);
      const live = piece && { runId, endMs: piece.endMs, last: piece.last, closing: stopped, cutAt: piece.cutAt };
      return thenCheckUsage(sendAudioSlice(roomId, sequence, wav, live, cancel.signal), refs.stored.current?.userId);
    },
    {
      onSuccess: (sequence, told) => {
        settle(sequence);
        if (!current()) return;
        deps.dispatch({ type: 'SLICE_SUCCEEDED' });
        // P1592: a silent slice (nothing stored) tells nothing, so the last place told stays.
        if (told) deps.setDestination(told);
      },
      onError: (err, sequence) => {
        settle(sequence);
        // A piece of a capture that is over must never stop, move or alarm the one that replaced it.
        if (!current()) return;
        // P1604 rule 8: the roll ended this room and seated the person in the next one; carry on there.
        if (err instanceof SliceRefusedError && err.movedTo) {
          void refs.move.current(err.movedTo);
          return;
        }
        // A refusal, or (P1822) the month's transcription used up: stop, and say why.
        if (stoppedFor(err, refs.hardStop.current)) return;
        console.error(`[room-capture] slice ${sequence} failed:`, err);
        deps.dispatch({ type: 'SLICE_FAILED' });
      },
      onDrop: (sequence) => {
        settle(sequence);
        console.warn(`[room-capture] slice ${sequence} dropped — upload queue full`);
        if (current()) deps.dispatch({ type: 'SLICE_FAILED' });
      },
    },
  );

  const send = (wav: Uint8Array, sequence: number) => { pending += 1; queue(wav, sequence); };

  /**
   * May the final piece (or marker) leave? Its audio was recorded BEFORE the stop, but the stop has already flipped the
   * flags an ordinary piece is checked against, so those are not asked. Instead: this run was installed (a recorder discarded
   * on arrival recorded nothing), the stop's kind allows it (a person's own End and a room move flush; sign-out, a refusal,
   * a sweep, teardown and another tab's End do not, and after sign-out nothing at all is sent), and nobody muted in ANOTHER
   * tab (that press reaches this tab late, so audio after it could be in the piece; a mute here is the press itself).
   */
  const mayFinish = (): boolean => {
    if (!recorder || h.slices !== recorder) return false;
    if (h.tail && !h.tail.flush) {
      abort();
      return false;
    }
    return !(callMuted() && !callMutedHere());
  };

  const finish = (wav: Uint8Array, sequence: number, endMs: number, marker: boolean) => {
    stopped = true;
    if (!mayFinish()) {
      if (pending <= 0) h.liveRuns.delete(abort);
      return;
    }
    pieces.set(sequence, { endMs, last: true, marker, cutAt: Date.now() });
    tailSequence = sequence;
    // A quick pause and resume leaves two runs closing at once: the report waits for both.
    const own = new Promise<void>((resolve) => { settleTail = resolve; });
    const tail: Promise<void> = Promise.all([h.liveTail, own]).then(() => { if (h.liveTail === tail) h.liveTail = null; });
    h.liveTail = tail;
    send(wav, sequence);
  };

  return {
    runId,
    attach: (r) => { recorder = r; },
    onSlice: (wav, sequence, piece) => {
      if (piece?.last) return finish(wav, sequence, piece.endMs, false);
      if (refs.paused.current || !current() || callMuted()) return;   // P1802: never a slice while muted in a call
      if (piece) pieces.set(sequence, { endMs: piece.endMs, last: false, marker: false, cutAt: Date.now() });
      send(wav, sequence);
    },
    onEnd: (sequence, endMs) => finish(NO_AUDIO, sequence, endMs, true),
  };
}

/**
 * Resolves when the stopped run's final piece (or marker) has settled (success, failure or drop), or after LIVE_TAIL_WAIT_MS.
 * Resolves at once when there is none, so a capture with no final piece reports exactly when it did before.
 */
export function afterLiveTail(h: MediaHandles): Promise<void> {
  const tail = h.liveTail;
  if (!tail) return Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => { timer = setTimeout(resolve, LIVE_TAIL_WAIT_MS); });
  return Promise.race([tail, bound]).finally(() => clearTimeout(timer));
}
