/**
 * @file use-ring-signals.ts
 * @description P1711 D21, D27: what a ringing call does besides the card.
 * - The person called: the ringtone, vibration where the browser allows it (a visible tab, after an earlier press), the
 *   tab title alternating with "📞 {name} is calling…" while the tab is hidden, and the notification (only if allowed,
 *   shown while the tab is hidden, closed by tag whenever ringing ends). None of it on iPhone or iPad (a notice only).
 * - The caller: the ringback from "Ringing…" until ringing ends.
 * Everything stops at once when ringing ends for any reason, including sign-out (the provider unmounts this).
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { startTone } from '@/lib/calls/call-sounds';
import { RING_PERIOD_MS } from '@/lib/calls/call-sound-notes';
import { isStoreApp } from '@/lib/store-app';
import { handedOverCall, subscribeHandover } from '@/lib/store-app-calls';
import { appFloating, subscribeAppFloating } from '@/lib/store-app-call-view';
import { closeCallNotice, showCallNotice } from '@/lib/calls/call-notify';
import { CALL_SIGNAL_COPY } from '@/app/pages/chat/call/call-screen-copy';
import type { Incoming, Outgoing } from './use-direct-call-flow';

const VIBRATE = [400, 200, 400];
/** P1918: the vibration repeats with the ring, from the ring's own period. */
const VIBRATE_EVERY_MS = RING_PERIOD_MS;
const TITLE_EVERY_MS = 1000;

/** The page itself is in front. P1910: in the Android app's small floating window it is drawn but the app is put away, so
 *  the phone rings by itself, as with the app in the background. */
const inFront = () => document.visibilityState === 'visible' && !appFloating();

export function useRingSignals(incoming: Incoming | null, outgoing: Outgoing | null): void {
  // A call already accepted on the phone's call screen does not ring again on the page while it is being answered.
  const handedOver = useSyncExternalStore(subscribeHandover, handedOverCall, () => null);
  const ringId = incoming && !incoming.noticeOnly && !incoming.answered && incoming.callId !== handedOver ? incoming.callId : null;
  const name = incoming?.callerName ?? null;
  const conversationId = incoming?.conversationId ?? null;
  // Review round 2 (Codex 11): the caller's name often arrives after ringing starts. It is read through a ref, so its
  // arrival neither closes the notification (closing marks the call's tag closed for good) nor shows a second one.
  const nameRef = useRef(name);
  nameRef.current = name;

  // The ringtone, for as long as this call rings here. P1738 Part B: in the store app, only while the page is on screen;
  // with the app put away the phone itself rings (its own ringtone and call screen), so the two never ring together.
  useEffect(() => {
    if (!ringId) return;
    if (!isStoreApp()) return startTone('ring');
    let stop: (() => void) | null = null;
    const sync = () => {
      if (inFront()) {
        if (!stop) stop = startTone('ring');
      } else if (stop) {
        stop();
        stop = null;
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    const unfollow = subscribeAppFloating(sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      unfollow();
      if (stop) stop();
    };
  }, [ringId]);

  // Vibration, while the tab is visible (the browser refuses it otherwise).
  useEffect(() => {
    if (!ringId || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    const buzz = () => {
      if (inFront()) {
        try {
          navigator.vibrate(VIBRATE);
        } catch {
          // not allowed yet (no press on the page)
        }
      }
    };
    buzz();
    const t = setInterval(buzz, VIBRATE_EVERY_MS);
    return () => {
      clearInterval(t);
      try {
        navigator.vibrate(0);
      } catch {
        // nothing to stop
      }
    };
  }, [ringId]);

  // The tab title and the notification, while the tab is hidden.
  useEffect(() => {
    // P1738 Part B: the store app shows its own call screen, never a second, web notice.
    if (!ringId || !conversationId || isStoreApp()) return;
    const original = document.title;
    let on = false;
    let timer: ReturnType<typeof setInterval> | null = null;
    let noticed = false;
    const sync = () => {
      if (document.visibilityState === 'hidden') {
        if (!noticed) {
          noticed = true;
          void showCallNotice({
            callId: ringId,
            title: CALL_SIGNAL_COPY.noticeTitle(nameRef.current),
            body: CALL_SIGNAL_COPY.noticeBody,
            url: `/chats/c/${conversationId}`,
          });
        }
        if (!timer) {
          timer = setInterval(() => {
            on = !on;
            document.title = on ? CALL_SIGNAL_COPY.tabTitle(nameRef.current) : original;
          }, TITLE_EVERY_MS);
        }
      } else {
        if (timer) clearInterval(timer);
        timer = null;
        on = false;
        document.title = original;
      }
    };
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      if (timer) clearInterval(timer);
      document.title = original;
      void closeCallNotice(ringId);
    };
  }, [ringId, conversationId]);

  // The caller's ringback, from "Ringing…".
  const ringback = outgoing?.phase === 'ringing' ? outgoing.callId : null;
  useEffect(() => {
    if (!ringback) return;
    return startTone('ringback');
  }, [ringback]);
}
