/**
 * @file IncomingCall.tsx
 * @description P1711 D21: an incoming direct call, on any page and above the call screen. A card at the top centre on
 * desktop; the whole screen on a phone. The caller's photo and name, "is calling you…" (or "Video call…"), and red
 * Decline with green Accept ("End and accept" while already in a call). Accept takes the microphone first; a refusal
 * shows help here and the call keeps ringing to its deadline. On iPhone and iPad it is a notice only, with Dismiss.
 * After a refused accept (ended, answered on another device) a short note shows instead, for three seconds.
 * P1943: the Android app draws this same screen over a locked phone (CallScreen.java). Change one, change the other.
 * P1921: a call accepted on the phone's own call screen shows here as "Connecting…" with one red Leave button, never as ringing again.
 */
import { useLanguage } from '@/i18n/use-language';
import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Phone, PhoneOff, Video } from 'lucide-react';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { Button } from '@/components/ui/button';
import { useRoomCall, callBusy, type CallContextValue } from '@/app/contexts/call-context';
import { useOfflineStripShown } from '@/app/contexts/offline-status-context';
import type { Incoming, IncomingClosed } from '@/app/contexts/use-direct-call-flow';
import type { HandoverView } from '@/app/contexts/use-call-handover';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { CALL_SCREEN_COPY, INCOMING_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { chatName } from './call-ui-kit';
import { useRecordingOff } from '@/app/pages/chat/use-chat-home';
import { CallRings } from './CallRings';
import { RoundButton } from './RoundButton';
import { usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import { useAboveModal } from './use-above-modal';
import { useFocusTrap } from './use-focus-trap';

// Full screen under 1024 px (D21, the call screen's breakpoint, DESKTOP_QUERY), a card at the top centre above it.
// `pointer-events-auto`: an open modal dialog turns pointer events off on the body (see use-above-modal.ts).
// P1918 D4: on a phone the two buttons stand in a dock 28 px above the bottom edge (12 px above the phone's own inset where
// that is larger) and the caller is centred in the room above it. Held low (500 px), the screen is one centred column that
// scrolls when it does not fit (`my-auto` on its ends, not `justify-center`, which would cut the top). Class names are
// written out in full: Tailwind reads them from the source.
const SHELL =
  'pointer-events-auto fixed z-[80] flex flex-col outline-none items-center bg-neutral-900 text-white inset-0 gap-8 px-6 pt-[max(2rem,env(safe-area-inset-top))] pb-[max(1.75rem,calc(env(safe-area-inset-bottom)+0.75rem))] max-lg:[@media(max-height:500px)]:gap-4 max-lg:[@media(max-height:500px)]:overflow-y-auto max-lg:[@media(max-height:500px)]:pb-[max(0.5rem,env(safe-area-inset-bottom))] max-lg:[@media(max-height:500px)]:pt-[max(0.5rem,env(safe-area-inset-top))] lg:inset-auto lg:left-1/2 lg:w-[22rem] lg:-translate-x-1/2 lg:justify-start lg:gap-4 lg:rounded-2xl lg:p-5 lg:shadow-2xl lg:ring-1 lg:ring-white/10';
/** The caller and the blocked-microphone line: the room above the dock on a phone, the card's first rows on a desktop. */
const ABOVE = 'flex flex-1 flex-col items-center justify-center gap-8 max-lg:[@media(max-height:500px)]:mt-auto max-lg:[@media(max-height:500px)]:flex-none max-lg:[@media(max-height:500px)]:gap-4 lg:flex-none lg:gap-4';
/** A phone's dock: 64 px buttons, each centred in a 104 px column (the width the longest word, "End and accept", is cut
 *  to), 32 px between the columns: 272 px wide, inside 320 px. A desktop's card keeps its two loose buttons. */
const BUTTONS =
  'flex shrink-0 items-start justify-center gap-8 rounded-full bg-neutral-800 px-4 pb-3 pt-3.5 ring-1 ring-inset ring-white/[0.09] max-lg:[&_button:focus-visible]:ring-offset-neutral-800 max-lg:[@media(max-height:500px)]:mb-auto max-lg:[@media(max-height:500px)]:p-2 lg:items-end lg:gap-10 lg:rounded-none lg:bg-transparent lg:p-0 lg:ring-0';
const COLUMN = 'flex w-[6.5rem] justify-center lg:w-auto';
const CIRCLE = 'h-16 w-16 max-lg:[@media(max-height:500px)]:h-14 max-lg:[@media(max-height:500px)]:w-14 lg:h-14 lg:w-14';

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

/** The caller's picture and name with a status line. P1918: a ringing phone draws rings around the picture (`rings`); a
 *  desktop's card never does. P1921: a handed-over call draws none and says "Connecting…". */
function Caller({ name, avatarUrl, rings, video, status }: { name: string; avatarUrl: string | null; rings: boolean; video: boolean; status: string }) {
  return (
    <div className="isolate flex flex-col items-center gap-7 text-center max-lg:[@media(max-height:500px)]:gap-3 lg:gap-3">
      <span className="relative flex rounded-full">
        {rings && <CallRings className="lg:hidden" />}
        <PersonAvatar person={{ name, avatarUrl, hasPledged: false }} size="lg" className="!h-24 !w-24 !text-3xl lg:!h-16 lg:!w-16 lg:!text-xl" />
      </span>
      <div className="min-w-0">
        <p id="incoming-call-name" className="max-w-[18rem] truncate text-xl font-semibold lg:text-lg">{name}</p>
        <p id="incoming-call-status" className="flex items-center justify-center gap-1.5 text-sm text-white/75">
          {video && <Video className="h-4 w-4" aria-hidden="true" />}
          {status}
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
  useLanguage();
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
      <div className={ABOVE}>
        <Caller name={INCOMING_COPY.who(incoming.callerName)} avatarUrl={incoming.callerAvatarUrl} rings video={incoming.video} status={incoming.video ? INCOMING_COPY.video : INCOMING_COPY.audio} />
        {incoming.micBlocked && <p role="alert" className="text-center text-sm text-white">{INCOMING_COPY.micBlocked}</p>}
      </div>
      <div className={BUTTONS} data-testid="incoming-call-dock">
        <div className={COLUMN}>
          <RoundButton testId="incoming-decline" sizeClass={CIRCLE} label={INCOMING_COPY.decline} tone="end" icon={<PhoneOff className="h-6 w-6" />} onClick={ctx.direct.decline} />
        </div>
        <div className={COLUMN}>
          <RoundButton
            testId="incoming-accept"
            primaryAction="accept-call"
            sizeClass={CIRCLE}
            label={busy ? INCOMING_COPY.endAndAccept : INCOMING_COPY.accept}
            tone="accept"
            busy={incoming.answering}
            autoFocus={typedOver === null}
            icon={incoming.video ? <Video className="h-6 w-6" /> : <Phone className="h-6 w-6" />}
            onClick={ctx.direct.accept}
          />
        </div>
      </div>
    </div>
  );
}

/** P1921: a call accepted on the phone's own call screen, shown connecting (no rings, no Accept) with one red button. */
function Connecting({ handover, ctx }: { handover: HandoverView; ctx: CallContextValue }) {
  useLanguage();
  const ref = useRef<HTMLDivElement>(null);
  const top = useCardTop();
  const chats = useContext(ChatContext)?.chats;
  const chat = handover.conversationId ? chats?.find((c) => c.conversationId === handover.conversationId) : undefined;
  const name = handover.callerName || chatName(chat, '') || INCOMING_COPY.who(null);
  const [returnTo] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  useAboveModal(ref);
  useFocusTrap(ref, returnTo);
  return (
    <div ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-label={INCOMING_COPY.label(name)} aria-describedby="incoming-call-status" data-testid="incoming-connecting" className={`${SHELL} ${top.desktop}`}>
      <div className={ABOVE}>
        <Caller name={name} avatarUrl={handover.callerAvatarUrl} rings={false} video={false} status={CALL_SCREEN_COPY.connecting} />
      </div>
      <div className={BUTTONS} data-testid="incoming-call-dock">
        <div className={COLUMN}>
          <RoundButton testId="incoming-connecting-leave" sizeClass={CIRCLE} label={CALL_SCREEN_COPY.leave} tone="end" icon={<PhoneOff className="h-6 w-6" />} onClick={ctx.direct.giveUpHandover} />
        </div>
      </div>
    </div>
  );
}

function NoticeOnly({ incoming, ctx }: { incoming: Incoming; ctx: CallContextValue }) {
  useLanguage();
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
  useLanguage();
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
  const recordingOff = useRecordingOff(!!ctx?.direct.incoming || !!ctx?.direct.incomingClosed || !!ctx?.direct.handover);
  if (!ctx) return null;
  const { incoming, incomingClosed, handover, handoverPending } = ctx.direct;
  if (!recordingOff) return null;
  // P1921: a different call ringing in keeps its own Decline and Accept; the handed-over call shows connecting.
  const otherRinging = !!incoming && incoming.callId !== handover?.callId;
  if (handover && !otherRinging) {
    return createPortal(<Connecting handover={handover} ctx={ctx} />, document.body);
  }
  // P1921 review: accepted on the phone and waiting for the app to confirm it: never its Accept, for that moment.
  if (incoming && incoming.callId === handoverPending) return null;
  if (incoming) {
    return createPortal(incoming.noticeOnly ? <NoticeOnly incoming={incoming} ctx={ctx} /> : <Ringing incoming={incoming} ctx={ctx} />, document.body);
  }
  if (incomingClosed) {
    return createPortal(<ClosedNote closed={incomingClosed} />, document.body);
  }
  return null;
}
