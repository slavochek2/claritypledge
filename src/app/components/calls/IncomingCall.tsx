/**
 * @file IncomingCall.tsx
 * @description P1711 D21: an incoming direct call, on any page and above the call screen. A card at the top centre on
 * desktop; the whole screen on a phone. The caller's photo and name, "is calling you…" (or "Video call…"), and red
 * Decline with green Accept ("End and accept" while already in a call). Accept takes the microphone first; a refusal
 * shows help here and the call keeps ringing to its deadline. On iPhone and iPad it is a notice only, with Dismiss.
 * After a refused accept (ended, answered on another device) a short note shows instead, for three seconds.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Phone, PhoneOff, Video } from 'lucide-react';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { Button } from '@/components/ui/button';
import { useRoomCall, callBusy, type CallContextValue } from '@/app/contexts/call-context';
import { useOfflineStripShown } from '@/app/contexts/offline-status-context';
import type { Incoming, IncomingClosed } from '@/app/contexts/use-direct-call-flow';
import { INCOMING_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { useRecordingOff } from '@/app/pages/chat/use-chat-home';
import { RoundButton } from './RoundButton';
import { usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import { useAboveModal } from './use-above-modal';
import { useFocusTrap } from './use-focus-trap';

// Full screen under 1024 px (D21, the call screen's breakpoint, DESKTOP_QUERY), a card at the top centre above it.
// `pointer-events-auto`: an open modal dialog turns pointer events off on the body (see use-above-modal.ts).
const SHELL =
  'pointer-events-auto fixed z-[80] flex flex-col outline-none items-center bg-neutral-900 text-white inset-0 justify-center gap-8 px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))] lg:inset-auto lg:left-1/2 lg:w-[22rem] lg:-translate-x-1/2 lg:justify-start lg:gap-4 lg:rounded-2xl lg:p-5 lg:shadow-2xl lg:ring-1 lg:ring-white/10';

const INCOMING_ACTIONS = ['accept-call'] as const;

/** Where the cards near the top start: below the iPhone status bar in a home-screen web app (viewport-fit=cover), and
 *  below the offline strip while it shows (review round 5e, Gemini 4, GLM 3). The phone's full-screen card covers both. */
const CARD_TOP = {
  online: { small: 'top-[max(1rem,env(safe-area-inset-top))]', desktop: 'lg:top-4' },
  offline: { small: 'top-[calc(2.75rem+env(safe-area-inset-top))]', desktop: 'lg:top-[calc(2.75rem+env(safe-area-inset-top))]' },
};

function useCardTop() {
  return useOfflineStripShown() ? CARD_TOP.offline : CARD_TOP.online;
}

function Caller({ incoming }: { incoming: Incoming }) {
  const name = INCOMING_COPY.who(incoming.callerName);
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <PersonAvatar person={{ name, avatarUrl: incoming.callerAvatarUrl, hasPledged: false }} size="lg" className="!h-24 !w-24 !text-3xl lg:!h-16 lg:!w-16 lg:!text-xl" />
      <div className="min-w-0">
        <p id="incoming-call-name" className="max-w-[18rem] truncate text-xl font-semibold lg:text-lg">{name}</p>
        <p id="incoming-call-status" className="flex items-center justify-center gap-1.5 text-sm text-white/75">
          {incoming.video && <Video className="h-4 w-4" aria-hidden="true" />}
          {incoming.video ? INCOMING_COPY.video : INCOMING_COPY.audio}
        </p>
      </div>
    </div>
  );
}

/** Typing into a field (a message, a search): an Enter meant for it must not answer a call that rang in meanwhile. */
function isTyping(el: HTMLElement | null) {
  return !!el && (el.isContentEditable || el.matches('input, textarea, select'));
}

function Ringing({ incoming, ctx }: { incoming: Incoming; ctx: CallContextValue }) {
  const busy = callBusy(ctx.call.status) || ctx.direct.outgoing !== null;
  const ref = useRef<HTMLDivElement>(null);
  const top = useCardTop();
  // Review round 5e (GLM 1): read before Accept takes focus (autoFocus, on mount), so closing gives focus back there.
  const [returnTo] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  // Review round 5g (Opus N6): the call that rang in while focus was in a field does not start on Accept; the card holds
  // focus itself (useFocusTrap), so an Enter typed a moment late answers nothing.
  const [typedOver] = useState(() => (isTyping(returnTo) ? incoming.callId : null));
  const [firstCall] = useState(incoming.callId);
  useAboveModal(ref);
  // P1830: the card is a portal over any route, so the route field is a fixed label, never a path.
  usePrimaryActionWatch('call-incoming', 'call-overlay', INCOMING_ACTIONS);
  // Review round 5d (Gemini 2): a modal card keeps Tab inside itself; tabIndex -1 lets the call screen give it focus.
  useFocusTrap(ref, returnTo);
  // Review round 5f (Gemini NF3, Opus F5): a new call in the same card must not keep focus on the last call's Decline, so an
  // Enter meant for that Decline never declines this one. Review round 5h (Opus N6, Codex, GLM 4): nor start on Accept, so
  // a held or late Enter never answers a call not yet seen; the card holds focus itself and Tab reaches both buttons.
  // Focus elsewhere on the page is left where it is. The card's first call starts on Accept (autoFocus) as before.
  useEffect(() => {
    const card = ref.current;
    const at = document.activeElement;
    if (!card || incoming.callId === firstCall || (at && at !== document.body && !card.contains(at))) return;
    card.focus({ preventScroll: true });
  }, [incoming.callId, firstCall]);
  return (
    <div ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-label={INCOMING_COPY.label(incoming.callerName)} aria-describedby="incoming-call-status" data-testid="incoming-call" className={`${SHELL} ${top.desktop}`}>
      <Caller incoming={incoming} />
      {incoming.micBlocked && <p role="alert" className="text-center text-sm text-white">{INCOMING_COPY.micBlocked}</p>}
      <div className="flex items-end justify-center gap-12 lg:gap-10">
        <RoundButton testId="incoming-decline" label={INCOMING_COPY.decline} tone="end" icon={<PhoneOff className="h-6 w-6" />} onClick={ctx.direct.decline} />
        <RoundButton
          testId="incoming-accept"
          primaryAction="accept-call"
          label={busy ? INCOMING_COPY.endAndAccept : INCOMING_COPY.accept}
          tone="accept"
          busy={incoming.answering}
          autoFocus={typedOver === null}
          icon={incoming.video ? <Video className="h-6 w-6" /> : <Phone className="h-6 w-6" />}
          onClick={ctx.direct.accept}
        />
      </div>
    </div>
  );
}

function NoticeOnly({ incoming, ctx }: { incoming: Incoming; ctx: CallContextValue }) {
  const ref = useRef<HTMLDivElement>(null);
  const top = useCardTop();
  useAboveModal(ref);
  return (
    <div ref={ref} role="alertdialog" aria-label={INCOMING_COPY.label(incoming.callerName)} data-testid="incoming-call-notice" className={`pointer-events-auto fixed inset-x-4 z-[80] flex flex-col items-center gap-4 rounded-2xl bg-neutral-900 p-5 text-white shadow-2xl sm:left-1/2 sm:right-auto sm:w-[22rem] sm:-translate-x-1/2 ${top.small}`}>
      <p className="text-center text-sm">{INCOMING_COPY.iosNotice(incoming.callerName)}</p>
      <Button className="min-h-11 min-w-24" onClick={ctx.direct.dismissIncoming}>{INCOMING_COPY.dismiss}</Button>
    </div>
  );
}

function ClosedNote({ closed }: { closed: IncomingClosed }) {
  const top = useCardTop();
  return (
    <div role="status" data-testid="incoming-call-closed" className={`fixed left-1/2 z-[80] -translate-x-1/2 rounded-full bg-neutral-900 px-4 py-2.5 text-sm text-white shadow-lg ${top.small}`}>
      {closed === 'elsewhere' ? INCOMING_COPY.elsewhere : INCOMING_COPY.ended}
    </div>
  );
}

export function IncomingCall() {
  const ctx = useRoomCall();
  // The card names and shows the caller: session recording is off before it mounts (privacy policy, as the chat pages).
  // Its closed note too (review round 4, Codex 4): a ring cancelled before its card drew still shows a call surface.
  const recordingOff = useRecordingOff(!!ctx?.direct.incoming || !!ctx?.direct.incomingClosed);
  if (!ctx) return null;
  const { incoming, incomingClosed } = ctx.direct;
  if (!recordingOff) return null;
  if (incoming) {
    return createPortal(incoming.noticeOnly ? <NoticeOnly incoming={incoming} ctx={ctx} /> : <Ringing incoming={incoming} ctx={ctx} />, document.body);
  }
  if (incomingClosed) {
    return createPortal(<ClosedNote closed={incomingClosed} />, document.body);
  }
  return null;
}
