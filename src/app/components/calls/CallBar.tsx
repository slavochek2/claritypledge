/**
 * @file CallBar.tsx
 * @description P1711 D24: the strip. While the call screen is minimised, a green strip at the top of every page (the
 * call's own chat included) with the chat's name, the timer (or Ringing…, Reconnecting…), Mute, and the red Leave (every
 * answered call, P1793) or Cancel (ringing). Tapping the name returns to the call screen. It keeps D8's place
 * rules: in normal flow inside its slot, never covering the transcript bar. It also says how a call ended when that
 * happened while minimised.
 */
import { Mic, MicOff, PhoneOff } from 'lucide-react';
import { useContext, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { callBusy, useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { ROOM_CALL_COPY, endMessage } from '@/app/pages/chat/call/call-room-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { LiveSessionAnnouncer, LiveSessionText } from '@/app/components/session/LiveSessionText';
import { useRecordingOff } from '@/app/pages/chat/use-chat-home';
import type { ChatSummary } from '@/app/data/chat-service';
import { endMyOpenListeningRound } from '@/app/data/call-listening-game';
import { chatOffersListeningGame } from '@/app/data/call-listening-chat';
import { pillWaitingText } from '@/app/pages/chat/meeting/meeting-copy';
import { useHostWaiting } from '@/app/pages/chat/meeting/use-host-waiting';
import { requestPeopleOpen } from './call-people-intent';
import { AFTER_LEAVE_COPY, screenModel } from './call-screen-model';
import { chatName, useNow } from './call-ui-kit';
// Green-700 keeps white text above 4.5:1. The buttons drop to a second line rather than squeeze the name on a narrow phone.
const ROW = 'flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 bg-green-700 px-4 py-1 text-sm text-white';
const ICON_BTN = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';

/** Mute and Leave/End/Cancel on the strip. */
function StripControls({ ctx, model, ringing }: { ctx: CallContextValue; model: NonNullable<ReturnType<typeof screenModel>>; ringing: boolean }) {
  const { call, direct } = ctx;
  const muted = ringing ? direct.preMuted : call.muted;
  const toggleMute = ringing ? direct.togglePreMute : () => void call.toggleMute();
  const leaveCall = () => {
    if (chatOffersListeningGame(model.chat?.kind)) void endMyOpenListeningRound(model.conversationId);
    void ctx.leave();
  };
  const end = ringing ? direct.closeOutgoing : leaveCall;
  const endLabel = ringing ? CALL_SCREEN_COPY.cancel : CALL_SCREEN_COPY.leave; // P1793: Leave in a one-on-one too
  return (
    <div className="ml-auto flex shrink-0 gap-2">
      {!(call.micLost && !ringing) && model.mode !== 'outcome' && (
        <button type="button" data-testid="call-bar-mute" aria-label={muted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} onClick={toggleMute} className={`${ICON_BTN} ${muted ? 'bg-white text-green-800' : 'bg-white/20 hover:bg-white/30'}`}>
          {muted ? <MicOff className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
        </button>
      )}
      <button type="button" data-testid="call-bar-end" aria-label={endLabel} onClick={end} className={`${ICON_BTN} bg-red-600 hover:bg-red-700`}>
        <PhoneOff className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

/** `onReturn`: what tapping the name does; the bar returns to the call screen, the principle overlay closes itself.
 *  `fallback`: drawn where the strip has nothing to show (a call that ended), so the overlay keeps a way back. */
function Strip({ ctx, chats, onReturn, fallback = null }: { ctx: CallContextValue; chats: readonly ChatSummary[]; onReturn?: () => void; fallback?: ReactNode }) {
  const now = useNow(true);
  const model = screenModel(ctx, chats, now);
  const waiting = useHostWaiting().count; // P1825 §5: the host's count, so a knock shows while the call is minimised
  if (!model || model.mode === 'ended' || model.mode === 'refused') return <>{fallback}</>;
  const ringing = model.mode === 'ringing' || model.mode === 'outcome';
  const waitingText = waiting > 0 ? pillWaitingText(waiting) : '';
  // Pressing the pill while someone waits opens the full call on People; otherwise as before.
  const openCall = () => {
    if (waiting > 0) requestPeopleOpen();
    ctx.setScreenOpen(true);
  };
  return (
    <div data-testid="call-bar">
      <div className={ROW}>
        <button
          type="button"
          data-testid="call-bar-return"
          aria-label={`${model.name}${waitingText} · ${CALL_SCREEN_COPY.tapToReturn}`}
          onClick={onReturn ?? openCall}
          className="flex min-h-11 min-w-32 flex-1 flex-col items-start justify-center rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          {/* Review round 4 (visual QA): the name gives way at narrow widths, the timer never does. */}
          <span data-testid="call-bar-label" className="flex w-full min-w-0 font-medium">
            <span className="truncate">{model.name}</span>
            {model.status && <span data-testid="call-bar-status" className="shrink-0 whitespace-pre tabular-nums">{` · ${model.status}`}</span>}
            {waitingText && <span data-testid="call-bar-waiting" className="shrink-0 whitespace-pre tabular-nums">{waitingText}</span>}
          </span>
          <span className="text-xs text-white/80">{CALL_SCREEN_COPY.tapToReturn}</span>
        </button>
        <StripControls ctx={ctx} model={model} ringing={ringing} />
      </div>
      <BarLiveLine name={!ringing ? ctx.live?.starterName ?? null : null} />
    </div>
  );
}

/** The bar's transcribing line, and its announcer, which stays mounted so the line appearing is said (review round 15,
 *  Codex 5). Review round 13 (Codex 3): the name is cut short on its own, so "is transcribing" stays whole here too. */
function BarLiveLine({ name }: { name: string | null }) {
  return (
    <>
      <LiveSessionAnnouncer name={name} />
      {name && (
        <p data-testid="call-bar-live" className="min-h-8 border-b bg-muted/40 px-4 py-1.5 text-sm text-muted-foreground">
          <LiveSessionText name={name} />
        </p>
      )}
    </>
  );
}

/** The same green strip (timer, Mute, Leave) for a full-screen layer that sits over the call screen (P1725 UAT 3).
 *  Renders `fallback` where there is no call context (a bare render) or nothing to show. */
export function CallStrip({ onReturn, fallback = null }: { onReturn: () => void; fallback?: ReactNode }) {
  const ctx = useRoomCall();
  const chat = useContext(ChatContext);
  if (!ctx || !chat) return <>{fallback}</>;
  return <Strip ctx={ctx} chats={chat.chats} onReturn={onReturn} fallback={fallback} />;
}

export function CallBar() {
  const ctx = useRoomCall();
  // The bar is on every page, so it renders before the session restores and while signed out, when the chat context
  // is null by design (chat-provider.tsx); read the context and render nothing there.
  const chat = useContext(ChatContext);
  // It names the chat on any page: session recording is off before it draws, as the call screen (review round 3, Gemini 4).
  const shows = !!ctx && !!chat && !ctx.screenOpen && (callBusy(ctx.call.status) || !!ctx.direct.outgoing || ctx.call.status === 'failed');
  const recordingOff = useRecordingOff(shows);
  if (!ctx || !chat || ctx.screenOpen || !recordingOff) return null;
  if (callBusy(ctx.call.status) || ctx.direct.outgoing) return <Strip ctx={ctx} chats={chat.chats} />;
  const { call } = ctx;
  const lastChat = ctx.lastConversationId;
  if (call.status === 'failed' && call.failure && !ctx.dismissed && lastChat) {
    const name = chatName(chat.chats.find((c) => c.conversationId === lastChat));
    return (
      <div data-testid="call-bar">
        <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-muted/40 px-4 py-1 text-sm">
          <p role="alert" data-testid="call-bar-end-message" className="min-w-0 flex-1">
            <span className="font-medium">{name}: </span>
            {endMessage(call.failure, ctx.endReason)}
          </p>
          <LostRejoin ctx={ctx} />
          <Button variant="ghost" className="min-h-10 shrink-0" onClick={() => { ctx.dismiss(); if (ctx.left?.lost) ctx.closeLeft(); }}>
            {ROOM_CALL_COPY.dismiss}
          </Button>
        </div>
      </div>
    );
  }
  return null;
}

/** P1793 (review round 1, Opus 4, Gemini 2): a one-on-one whose connection was lost while the screen was minimised
 *  offers Rejoin here, as the leave screen does; it opens the screen, which shows the rejoin (or that the call ended). */
function LostRejoin({ ctx }: { ctx: CallContextValue }) {
  const left = ctx.left;
  if (!left?.lost || left.ended) return null;
  return (
    <Button
      className="min-h-10 shrink-0"
      data-testid="call-bar-rejoin"
      onClick={() => {
        ctx.dismiss();
        ctx.setScreenOpen(true);
        void ctx.rejoin();
      }}
    >
      {AFTER_LEAVE_COPY.rejoin}
    </Button>
  );
}
