/**
 * @file CallNotifyCard.tsx
 * @description P1770 (replaces P1711's strip in Chats): after a connected call ends, a small card on any page asks whether
 * to turn on call notifications. Not a dialog: it takes no focus and blocks nothing. "Turn on" asks the browser (the only
 * press that does). "Not now", or any answer but a refusal, closes it for good here; after a refusal it says, once, that
 * calls ring only while Clarity is open. It hides during a call or a ring.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { BellRing } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { callBusy, useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { notifyPermission, type NotifyPermission } from '@/lib/calls/call-notify';
import { turnOnAlerts } from '@/lib/web-push-registration';
import { isIOSDevice } from '@/lib/device/is-ios';
import { CALL_SCREEN_COPY } from './call-screen-copy';
import { hideCard, noteCallEnded, offerAccount, subscribeCard } from './call-notify-card-state';

// At the top, below the header and the end-of-call toast: the bottom holds the chat's message box and the phone's
// navigation. Under the call screen (z-50).
const CARD =
  'fixed inset-x-2 top-[calc(7rem+env(safe-area-inset-top))] z-40 flex flex-col gap-3 rounded-lg border bg-background p-4 text-sm text-foreground shadow-lg sm:left-auto sm:right-4 sm:w-80';

/** Notes the end of a call that connected, for the account that was in it. */
function useNoteCallEnd(ctx: CallContextValue | null): void {
  const status = ctx?.call.status ?? 'idle';
  const account = ctx?.account ?? null;
  const connected = useRef<string | null>(null);
  useEffect(() => {
    if (status === 'in-call' || status === 'reconnecting') connected.current = account;
    else if (!callBusy(status) && connected.current) {
      if (connected.current === account) noteCallEnded(account);
      connected.current = null;
    }
  }, [status, account]);
}

function inCallOrRinging(ctx: CallContextValue): boolean {
  return callBusy(ctx.call.status) || ctx.direct.incoming !== null || ctx.direct.outgoing !== null;
}

export function CallNotifyCard() {
  const ctx = useRoomCall();
  useNoteCallEnd(ctx);
  const offered = useSyncExternalStore(subscribeCard, offerAccount, () => null);
  if (!ctx?.account || offered !== ctx.account || isIOSDevice()) return null;
  // Hidden, not unmounted, during a call or ring: a refusal given then still shows its note afterwards (review round 1).
  return createPortal(<Card key={offered} account={offered} shown={!inCallOrRinging(ctx)} />, document.body);
}

function Card({ shown, account }: { shown: boolean; account: string }) {
  useLanguage();
  const [perm, setPerm] = useState<NotifyPermission>(() => notifyPermission());
  const [asked, setAsked] = useState(false);
  const [asking, setAsking] = useState(false);
  const [refocus, setRefocus] = useState(false);
  const askingNow = useRef(false);
  const turnOn = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const textId = useId();
  const refused = perm === 'denied';
  // Filled just after it mounts, so a screen reader hears it as a change (as call-part-boundary.tsx does).
  const [spoken, setSpoken] = useState('');
  const text = refused ? CALL_SCREEN_COPY.onlyWhileOpen : CALL_SCREEN_COPY.notifyOffer;
  useEffect(() => {
    const t = setTimeout(() => setSpoken(shown ? text : ''), 0);
    return () => clearTimeout(t);
  }, [shown, text]);
  // An answer given in another tab is read when this one is back in front, but not while this tab's own question is open:
  // its answer arrives through the press below.
  useEffect(() => {
    const reread = () => {
      if (!askingNow.current) setPerm(notifyPermission());
    };
    window.addEventListener('focus', reread);
    return () => window.removeEventListener('focus', reread);
  }, []);
  useEffect(() => {
    if (refused && refocus) close.current?.focus();
  }, [refused, refocus]);
  if (!shown || perm === 'granted' || perm === 'unsupported') return null;
  if (refused && !asked) return null; // refused before: the browser will not ask again

  const press = () => {
    if (asking) return;
    turnOn.current?.focus(); // Safari does not focus a tapped button
    setAsked(true);
    setAsking(true);
    askingNow.current = true;
    // P1812: also registers this browser for push (P1816 calls the same function).
    void turnOnAlerts(account).then((answer) => {
      askingNow.current = false;
      setRefocus(document.activeElement === turnOn.current);
      setAsking(false);
      setPerm(answer);
      if (answer !== 'denied') hideCard();
    });
  };

  return (
    <div className={CARD} role="region" aria-labelledby={textId} data-testid={refused ? 'call-notify-note' : 'call-notify-offer'}>
      <div className="flex items-start gap-2">
        <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
        <p id={textId} className="min-w-0 flex-1">{text}</p>
        <span role="status" className="sr-only">{spoken}</span>
      </div>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button ref={close} type="button" variant="ghost" className="min-h-11 text-muted-foreground" onClick={hideCard}>
          {refused ? CALL_SCREEN_COPY.notifyClose : CALL_SCREEN_COPY.notifyNotNow}
        </Button>
        {!refused && (
          <Button ref={turnOn} type="button" className="min-h-11 aria-disabled:pointer-events-none aria-disabled:opacity-70" aria-busy={asking || undefined} aria-disabled={asking || undefined} onClick={press}>
            {CALL_SCREEN_COPY.notifyTurnOn}
          </Button>
        )}
      </div>
    </div>
  );
}
