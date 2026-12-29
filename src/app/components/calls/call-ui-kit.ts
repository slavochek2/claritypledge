/**
 * @file call-ui-kit.ts
 * @description P1711 D24: pieces shared by the call screen, the incoming card and the strip: the chat's name, the
 * one-second clock, the wake lock and the ring refusal's message. The round buttons are RoundButton.tsx.
 */
import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import type { ChatSummary } from '@/app/data/chat-service';
import type { RingRefusal } from '@/app/data/chat-calls';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';

/** The chat's name as the call surfaces show it: the other person, the group, or the event. */
export function chatName(chat: ChatSummary | undefined, fallback: string = ROOM_CALL_COPY.inCall): string {
  if (!chat) return fallback;
  const name = chat.kind === 'dm' ? chat.other?.name : chat.kind === 'group' ? chat.org?.name : chat.kind === 'event' ? chat.event?.title : chat.kind === 'circle' ? chat.title?.trim() || t`Meeting` : undefined;
  return name ?? fallback;
}

/** Date.now(), updated every second while `on`. */
export function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** D24: keeps the screen awake while `on`, where the browser offers it; re-asked when the tab is shown again (the
 *  browser lets the lock go whenever the tab is hidden). */
export function useWakeLock(on: boolean): void {
  useEffect(() => {
    if (!on || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let live = true;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      void navigator.wakeLock.request('screen').then(
        (l) => {
          if (live) lock = l;
          else void l.release().catch(() => undefined);
        },
        () => undefined, // refused (battery saver, a policy): the call goes on
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release().catch(() => undefined);
    };
  }, [on]);
}

/** The message for a ring the server (or the microphone) refused. */
export function refusalMessage(r: RingRefusal | 'mic_refused' | null): string {
  if (!r) return ROOM_CALL_COPY.ends.failed;
  if (r === 'not_offered' || r === 'not_yours') return ROOM_CALL_COPY.ends.refused;
  return ROOM_CALL_COPY.ends[r];
}

