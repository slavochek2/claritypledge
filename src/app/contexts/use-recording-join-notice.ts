/**
 * @file use-recording-join-notice.ts
 * @description P1799 spec 2026-12-08 (b): before entering a call that is already recording, the person sees "This call
 * is being recorded" (plus "and transcribed" when it is) and chooses Join or Leave. `confirm` resolves true to go ahead.
 * A read that fails, or has not answered within READ_LIMIT_MS, lets the join go ahead: the call screen's "Recording" pill
 * then tells them within one poll, and a call that cannot be joined because a read stalled would be worse.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getLiveRecording } from '@/app/data/call-recordings';
import { getChatLiveTranscription } from '@/app/data/chat-live-transcription';

/** How long a join waits for the "is it recording" read before going ahead. */
export const READ_LIMIT_MS = 3000;

function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([p.catch(() => fallback), late]).finally(() => clearTimeout(timer));
}

export interface RecordingJoinNoticeState {
  ask: { transcribed: boolean } | null;
  /** `current`: whether this press still counts. Once it does not (a newer press, Leave), its late read asks nothing. */
  confirm: (conversationId: string, current?: () => boolean) => Promise<boolean>;
  answer: (join: boolean) => void;
}

export function useRecordingJoinNotice(): RecordingJoinNoticeState {
  const [ask, setAsk] = useState<{ transcribed: boolean } | null>(null);
  const pending = useRef<((join: boolean) => void) | null>(null);

  const answer = useCallback((join: boolean) => {
    const resolve = pending.current;
    pending.current = null;
    setAsk(null);
    resolve?.(join);
  }, []);

  const confirm = useCallback(async (conversationId: string, current: () => boolean = () => true): Promise<boolean> => {
    // Only the newest press decides. An earlier question still open is answered Leave now, not after the reads: an incoming
    // call can be accepted over it, and it must not stay on top of a call nobody records (review r8).
    if (pending.current) answer(false);
    // Review r3: both reads start together, so a join waits at most one READ_LIMIT_MS, not two in a row.
    const reading = within(Promise.resolve().then(() => getChatLiveTranscription(conversationId)).then((l) => l !== null), READ_LIMIT_MS, false);
    const live = await within(getLiveRecording(conversationId), READ_LIMIT_MS, null);
    if (!live) return true;
    const transcribed = await reading;
    if (!current()) return false; // it must not replace the question of a newer press
    return new Promise<boolean>((resolve) => {
      pending.current = resolve;
      setAsk({ transcribed });
    });
  }, [answer]);

  useEffect(() => () => { pending.current?.(false); }, []);
  return { ask, confirm, answer };
}
