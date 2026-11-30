/**
 * @file CallNotifyBanner.tsx
 * @description P1711 (founder, 2026-11-26: the offer does not belong on the call screen): the notification offer, as one
 * slim line at the top of the chats list, once this person has been in a call in this browser. "Turn on" asks the browser
 * (the only press that does); the close hides it for good here. After a refusal the line says, once, that calls ring only
 * while Clarity is open. Nothing shows once notifications are allowed, or where the browser has none.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { BellRing, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { askNotifications, notifyPermission, type NotifyPermission } from '@/lib/calls/call-notify';
import { isIOSDevice } from '@/lib/device/is-ios';
import { CALL_SCREEN_COPY } from './call-screen-copy';
import { hideBanner, offerWanted, subscribeCallsUsed } from './call-notify-banner-state';

const LINE = 'flex min-h-11 shrink-0 items-center gap-2 border-b bg-blue-50 px-3 text-sm text-foreground';
const CLOSE = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function CloseButton({ label, onClick, focusOnShow = false }: { label: string; onClick: () => void; focusOnShow?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (focusOnShow) ref.current?.focus();
  }, [focusOnShow]);
  return (
    <button ref={ref} type="button" aria-label={label} title={label} onClick={onClick} className={CLOSE}>
      <X className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

export function CallNotifyBanner() {
  // Review (Gemini 6): "been in a call" and "closed" are one store, so a close in another tab hides this one too.
  const wanted = useSyncExternalStore(subscribeCallsUsed, offerWanted, () => false);
  const [perm, setPerm] = useState<NotifyPermission>(() => notifyPermission());
  const textId = useId();
  const [asked, setAsked] = useState(false);
  // Review round 4 (Codex 11): while the browser's question is open, Turn on is busy and a second press asks nothing.
  const [asking, setAsking] = useState(false);
  // Review round 15 (Codex 3): the refusal moves focus to Close only if Turn on still had it when the answer came.
  const turnOn = useRef<HTMLButtonElement>(null);
  const [refocus, setRefocus] = useState(false);
  // Review (Codex 5): an answer given in another tab is read again when this one is back in front (a local read, no request).
  // Not while this tab's own question is open (review round 16, Codex 3): its answer comes through the press below, which
  // decides where focus goes; a re-read first would remove Turn on before that.
  const askingNow = useRef(false);
  useEffect(() => {
    const reread = () => {
      if (!askingNow.current) setPerm(notifyPermission());
    };
    window.addEventListener('focus', reread);
    return () => window.removeEventListener('focus', reread);
  }, []);
  const hide = hideBanner;
  // Review round 14 (Codex 3): an iPhone or iPad rings as a notice on the open page only (use-incoming-call.ts), never as
  // a notification, so the offer is not made there even where the browser has notifications.
  if (!wanted || perm === 'granted' || perm === 'unsupported' || isIOSDevice()) return null;
  const refused = perm === 'denied';
  // Only right after this person's own refusal here; a browser that refused before shows nothing.
  if (refused && !asked) return null;
  return (
    // Review round 13 (Gemini 5): the offer is a named region, so a screen reader meets it as one strip before its buttons.
    // Review round 15 (Codex 4): one line for the offer and the refusal note, so the status span below stays the same
    // element and the note is announced as a change to it (a live region mounted with its text can go unannounced).
    <div
      className={LINE}
      role={refused ? undefined : 'region'}
      aria-labelledby={refused ? undefined : textId}
      data-testid={refused ? 'call-notify-note' : 'call-notify-offer'}
    >
      <span role="status" className={refused ? 'min-w-0 flex-1' : 'sr-only'}>{refused ? CALL_SCREEN_COPY.onlyWhileOpen : ''}</span>
      {refused ? (
        <CloseButton label={CALL_SCREEN_COPY.notifyClose} onClick={hide} focusOnShow={refocus} />
      ) : (
        <>
          <BellRing className="h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
          <span id={textId} className="min-w-0 flex-1">{CALL_SCREEN_COPY.notifyOffer}</span>
          {/* Review (Gemini 3, GLM 2, Codex 7): one action inside a line is the shared filled-blue Button (design-system rule 8). */}
          <Button
            ref={turnOn}
            type="button"
            className="min-h-11 shrink-0 rounded-full px-3 aria-disabled:pointer-events-none aria-disabled:opacity-70"
            aria-busy={asking || undefined}
            aria-disabled={asking || undefined}
            onClick={(e) => {
              if (asking) return;
              // Focused on a tap too (Safari does not focus a tapped button), as the call screen's buttons (review round 16, Gemini 4).
              e.currentTarget.focus();
              setAsked(true);
              setAsking(true);
              askingNow.current = true;
              void askNotifications().then((p) => {
                askingNow.current = false;
                setRefocus(document.activeElement === turnOn.current);
                setAsking(false);
                setPerm(p);
              });
            }}
          >
            {CALL_SCREEN_COPY.notifyTurnOn}
          </Button>
          <CloseButton label={CALL_SCREEN_COPY.notifyNotNow} onClick={hide} />
        </>
      )}
    </div>
  );
}
