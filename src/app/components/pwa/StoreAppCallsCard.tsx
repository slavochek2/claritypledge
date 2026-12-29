/**
 * @file StoreAppCallsCard.tsx
 * @description P1738 Solution 5, P1849: turns "receive calls" on inside the store app. Mounted once, in ChatLayer.
 * - At the first open after sign-in it turns calls on by itself: Android shows its own notification question, or, with
 *   notifications already allowed, nothing is asked. Once per phone and account: never again by itself after a
 *   refusal or a "Turn off calls", and never during a call or a ring.
 * - When calls cannot ring (notifications refused, or the full-screen alert off) a card says so and opens Android's
 *   setting. With calls simply off, the card offers to turn them on.
 * It re-reads the settings whenever the app comes back to the screen, and re-registers the phone after any change.
 * Outside the app, or with an app build that cannot ring, it does nothing.
 */
import { useLanguage } from '@/i18n/use-language';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PhoneCall } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import { registerThisPhone } from '@/lib/push-registration';
import { STORE_APP_CALLS_COPY } from './store-app-calls-copy';
import { noteCallsAsked, openCallSetting, readCallSettings, setReceiveCalls, storeAppCanRingCalls, wasCallsAsked, forgetCallsAsked, type CallSettings } from '@/lib/store-app-calls';

const dismissKey = (userId: string) => `cp_receive_calls_card_closed:${userId}`;
function closedThisSession(userId: string): boolean {
  try { return sessionStorage.getItem(dismissKey(userId)) === '1'; } catch { return false; }
}

const CARD =
  'fixed inset-x-2 top-[calc(7rem+env(safe-area-inset-top))] z-40 flex flex-col gap-3 rounded-lg border bg-background p-4 text-sm text-foreground shadow-lg sm:left-auto sm:right-4 sm:w-80';

/** This phone's call settings, re-read on every return to the app, and the one way to change them. */
function usePhoneCalls(userId: string | null) {
  const [settings, setSettings] = useState<CallSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const lastCanRing = useRef<boolean | null>(null);
  // Who is signed in when an answer arrives. The wait can be long (Android's question is open), and registering the phone
  // for a person who has left would undo their sign-out.
  const current = useRef<string | null>(null);

  const reread = useCallback(async () => {
    if (!userId || !storeAppCanRingCalls()) return;
    const s = await readCallSettings();
    if (!s || current.current !== userId) return;
    if (lastCanRing.current !== null && s.canRing !== lastCanRing.current) void registerThisPhone(userId);
    lastCanRing.current = s.canRing;
    setSettings(s);
  }, [userId]);

  // One native request at a time: a second one while Android's question is open would replace the first.
  const change = useCallback(async (on: boolean): Promise<CallSettings | null> => {
    if (!userId || busyRef.current) return null;
    busyRef.current = true;
    setBusy(true);
    try {
      const s = await setReceiveCalls(on);
      if (s && current.current === userId) {
        lastCanRing.current = s.canRing;
        setSettings(s);
        void registerThisPhone(userId);
      }
      return s;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [userId]);

  useEffect(() => {
    current.current = userId;
    // Another account: nothing of the previous one's settings stays on screen while this one's are read.
    setSettings(null);
    lastCanRing.current = null;
    if (!userId) return;
    void reread();
    const onBack = () => { if (!document.hidden) void reread(); };
    document.addEventListener('visibilitychange', onBack);
    // Android's question may cover the app without hiding the page; closing it gives the page its focus back.
    window.addEventListener('focus', onBack);
    return () => {
      current.current = null;
      document.removeEventListener('visibilitychange', onBack);
      window.removeEventListener('focus', onBack);
    };
  }, [userId, reread]);

  return { settings, busy, change };
}

export function StoreAppCallsCard() {
  useLanguage();
  const ctx = useRoomCall();
  const userId = ctx?.account ?? null;
  // As CallNotifyCard: hidden during a call or a ring (review round 3).
  const callOrRing = !!ctx && (callBusy(ctx.call.status) || ctx.direct.incoming !== null || ctx.direct.outgoing !== null);
  const { settings, busy, change } = usePhoneCalls(userId);
  const [closedFor, setClosedFor] = useState<string | null>(null);
  /** The account whose one automatic question is open now: no card of ours meanwhile. */
  const [askingFor, setAskingFor] = useState<string | null>(null);
  /** Who went to Android's notification setting from the card: back with notifications on, calls turn on. */
  const wentToSettings = useRef<string | null>(null);
  /** Who this page load already asked: a request the app failed waits for the next open, never a loop. */
  const triedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!userId || !settings) return;
    // Already on: that was their answer, so a later "Turn off calls" is never undone here.
    if (settings.receiveCalls) { noteCallsAsked(userId); return; }
    if (callOrRing || busy) return;
    if (settings.notificationsEnabled && wentToSettings.current === userId) {
      wentToSettings.current = null;
      void change(true);
      return;
    }
    // Noted before asking, so an app closed on the open question does not ask again. Without storage nothing is asked
    // by itself: it could not be remembered, and the card offers it instead.
    if (document.hidden || triedFor.current === userId || wasCallsAsked(userId) || !noteCallsAsked(userId)) return;
    triedFor.current = userId;
    setAskingFor(userId);
    void change(true).then((s) => {
      if (!s) forgetCallsAsked(userId); // the app could not ask: the next open tries again
      setAskingFor(null);
    });
  }, [userId, settings, callOrRing, busy, change]);

  if (!userId || !settings || settings.canRing || callOrRing || askingFor === userId) return null;

  const close = () => {
    setClosedFor(userId);
    wentToSettings.current = null;
    // For this app session only: the card is the one place to turn calls on, so it comes back next time (review round 2).
    try { sessionStorage.setItem(dismissKey(userId), '1'); } catch { /* storage unavailable: closed for this page load */ }
  };

  if (!settings.receiveCalls && (closedFor === userId || closedThisSession(userId))) return null;
  if (!settings.receiveCalls && settings.notificationsEnabled) {
    return (
      <div role="region" aria-label={STORE_APP_CALLS_COPY.turnOn} className={CARD}>
        <p className="flex items-start gap-2"><PhoneCall className="mt-0.5 size-4 shrink-0 text-blue-700" aria-hidden />{STORE_APP_CALLS_COPY.offer}</p>
        <div className="flex gap-2">
          <Button className="min-h-11 flex-1" disabled={busy} onClick={() => void change(true)}>{STORE_APP_CALLS_COPY.turnOn}</Button>
          <Button variant="outline" className="min-h-11" onClick={close}>{STORE_APP_CALLS_COPY.notNow}</Button>
        </div>
      </div>
    );
  }
  // Android blocks the ring: say so, and open the setting that blocks it. After a refusal Android may no longer show its
  // question, so a button that asked again could do nothing.
  const which = !settings.notificationsEnabled ? 'notifications' : 'fullScreen';
  const openSetting = () => {
    if (which === 'notifications') wentToSettings.current = userId;
    void openCallSetting(which);
  };
  const turnOff = () => {
    close(); // the person does not want calls here: no offer to turn them on right after
    void change(false);
  };
  return (
    <div role="region" aria-label={STORE_APP_CALLS_COPY.cannotRing} className={CARD}>
      <p className="font-medium">{STORE_APP_CALLS_COPY.cannotRing}</p>
      <p>{which === 'notifications' ? STORE_APP_CALLS_COPY.needNotifications : STORE_APP_CALLS_COPY.needFullScreen}</p>
      <div className="flex gap-2">
        <Button className="min-h-11 flex-1" onClick={openSetting}>{STORE_APP_CALLS_COPY.openSetting}</Button>
        {settings.receiveCalls
          ? <Button variant="outline" className="min-h-11" disabled={busy} onClick={turnOff}>{STORE_APP_CALLS_COPY.turnOff}</Button>
          : <Button variant="outline" className="min-h-11" onClick={close}>{STORE_APP_CALLS_COPY.notNow}</Button>}
      </div>
    </div>
  );
}
