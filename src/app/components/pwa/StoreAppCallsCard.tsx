/**
 * @file StoreAppCallsCard.tsx
 * @description P1738 Solution 5, Permissions: inside the store app, a signed-in person whose phone cannot ring sees a
 * card to turn on "receive calls" (which asks for notification permission then, never at install). When the setting
 * is on but notifications or the full-screen alert are off, it says calls cannot ring and opens Android's setting.
 * It re-reads the settings whenever the app comes back to the screen, and re-registers the phone after any change.
 * Outside the app, or with an app build that cannot ring, it renders nothing.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { PhoneCall } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import { registerThisPhone } from '@/lib/push-registration';
import { STORE_APP_CALLS_COPY } from './store-app-calls-copy';
import { openCallSetting, readCallSettings, setReceiveCalls, storeAppCanRingCalls, type CallSettings } from '@/lib/store-app-calls';


const DISMISS_KEY = 'cp_receive_calls_card_closed';

const CARD =
  'fixed inset-x-2 top-[calc(7rem+env(safe-area-inset-top))] z-40 flex flex-col gap-3 rounded-lg border bg-background p-4 text-sm text-foreground shadow-lg sm:left-auto sm:right-4 sm:w-80';

export function StoreAppCallsCard() {
  const ctx = useRoomCall();
  const userId = ctx?.account ?? null;
  // As CallNotifyCard, which held this place: hidden during a call or a ring (review round 3).
  const callOrRing = !!ctx && (callBusy(ctx.call.status) || ctx.direct.incoming !== null || ctx.direct.outgoing !== null);
  const [settings, setSettings] = useState<CallSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const lastCanRing = useRef<boolean | null>(null);
  const [closed, setClosed] = useState(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) === '1'; } catch { return false; }
  });
  const reread = useCallback(async () => {
    if (!storeAppCanRingCalls()) return;
    const s = await readCallSettings();
    // The side effect stays outside the state updater, which React may run twice (review round 1, GLM).
    if (s && userId && lastCanRing.current !== null && s.canRing !== lastCanRing.current) void registerThisPhone(userId);
    if (s) lastCanRing.current = s.canRing;
    setSettings(s);
  }, [userId]);
  useEffect(() => {
    // Another account: nothing of the previous one's settings stays on screen while this one's are read.
    setSettings(null);
    lastCanRing.current = null;
    if (!userId) return;
    void reread();
    const onVisible = () => { if (!document.hidden) void reread(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [userId, reread]);

  if (!userId || !settings || settings.canRing || callOrRing) return null;

  // One native request at a time: a second press while Android's question is open would replace the first.
  const change = async (on: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const s = await setReceiveCalls(on);
      if (s) {
        setSettings(s);
        void registerThisPhone(userId);
      }
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    setClosed(true);
    // For this app session only: the card is the one place to turn calls on, so it comes back next time (review round 2).
    try { sessionStorage.setItem(DISMISS_KEY, '1'); } catch { /* storage unavailable: closed for this page load */ }
  };

  if (!settings.receiveCalls) {
    if (closed) return null;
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
  // On, but Android blocks the ring: say so, and open the setting that blocks it.
  const which = !settings.notificationsEnabled ? 'notifications' : 'fullScreen';
  return (
    <div role="region" aria-label={STORE_APP_CALLS_COPY.turnOn} className={CARD}>
      <p className="font-medium">{STORE_APP_CALLS_COPY.cannotRing}</p>
      <p>{which === 'notifications' ? STORE_APP_CALLS_COPY.needNotifications : STORE_APP_CALLS_COPY.needFullScreen}</p>
      <div className="flex gap-2">
        <Button className="min-h-11 flex-1" onClick={() => void openCallSetting(which)}>{STORE_APP_CALLS_COPY.openSetting}</Button>
        {/* The person may not want calls here after all: turning ringing off ends this card. */}
        <Button variant="outline" className="min-h-11" disabled={busy} onClick={() => void change(false)}>{STORE_APP_CALLS_COPY.turnOff}</Button>
      </div>
    </div>
  );
}
