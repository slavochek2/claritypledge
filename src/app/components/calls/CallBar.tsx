/**
 * @file CallBar.tsx
 * @description P1711 D24: the strip. While the call screen is minimised, a strip in the call screen's own dark colour at the top of every page (the
 * call's own chat included) with an arrow and "Return to call" (P1863), the chat's name, the timer (or Ringing…,
 * Reconnecting…), Mute, and the red End call (an answered one-on-one, which it ends for both, P1920) or Leave (group,
 * event, meeting) or Cancel (ringing). Pressing anything left of
 * Mute returns to the call screen. It keeps D8's place rules: in normal flow inside its slot, never covering the transcript bar. After the timer
 * it says "Transcribing" while the call is transcribed (P1863). It also says how a call ended when that happened while minimised.
 */
import { useLanguage } from '@/i18n/use-language';
import { ArrowLeft, Mic, MicOff, PhoneOff } from 'lucide-react';
import { useContext, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { callBusy, useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { ROOM_CALL_COPY, endMessage } from '@/app/pages/chat/call/call-room-copy';
import { CALL_HEADER_COPY, CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { SHORT } from '@/app/components/session/capture-status';
import { LiveSessionAnnouncer } from '@/app/components/session/LiveSessionText';
import { useRecordingOff } from '@/app/pages/chat/use-chat-home';
import type { ChatSummary } from '@/app/data/chat-service';
import { endMyOpenListeningRound } from '@/app/data/call-listening-game';
import { chatOffersListeningGame } from '@/app/data/call-listening-chat';
import { pillWaitingText } from '@/app/pages/chat/meeting/meeting-copy';
import { useHostWaiting } from '@/app/pages/chat/meeting/use-host-waiting';
import { requestPeopleOpen } from './call-people-intent';
import { AFTER_LEAVE_COPY, screenModel } from './call-screen-model';
import { RemovedRejoin } from './RemovedRejoin';
import { HostMutedLine } from './HostMutedLine';
import { chatName, useNow } from './call-ui-kit';
import { useCallBarTranscribing } from './use-capture-in-call-bar';
import { stripDraws } from './use-return-bar-shown';
// P1857 D58: the call screen's own near-black, not blue: blue here competed with the page's own blue main button. One row at every width: the name gives way, not the row.
const ROW = 'flex min-h-12 items-center gap-2 bg-neutral-900 text-sm text-white';
const ICON_BTN = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';

/** Mute and Leave/End/Cancel on the strip. Mute is white while muted: the founder's exception to the no-white-buttons rule (P1863). */
function StripControls({ ctx, model, ringing }: { ctx: CallContextValue; model: NonNullable<ReturnType<typeof screenModel>>; ringing: boolean }) {
  useLanguage();
  const { call, direct } = ctx;
  const muted = ringing ? direct.preMuted : call.muted;
  const toggleMute = ringing ? direct.togglePreMute : () => void call.toggleMute();
  const leaveCall = () => {
    if (chatOffersListeningGame(model.chat?.kind)) void endMyOpenListeningRound(model.conversationId);
    void ctx.leave();
  };
  const end = ringing ? direct.closeOutgoing : leaveCall;
  const endLabel = ringing ? CALL_SCREEN_COPY.cancel : model.direct ? CALL_SCREEN_COPY.endCall : CALL_SCREEN_COPY.leave; // P1920 D1
  return (
    <div className="flex shrink-0 gap-2">
      {!(call.micLost && !ringing) && model.mode !== 'outcome' && (
        <button type="button" data-testid="call-bar-mute" aria-label={muted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute} onClick={toggleMute} className={`${ICON_BTN} ${muted ? 'bg-white text-zinc-900' : 'bg-white/20 hover:bg-white/30'}`}>
          {muted ? <MicOff className="h-5 w-5" aria-hidden="true" /> : <Mic className="h-5 w-5" aria-hidden="true" />}
        </button>
      )}
      <button type="button" data-testid="call-bar-end" aria-label={endLabel} onClick={end} className={`${ICON_BTN} bg-red-600 hover:bg-red-700`}>
        <PhoneOff className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}

/**
 * P1863: the way back, everything on the bar left of Mute: the arrow, "Return to call", then `children` (the call's name
 * and status), on the same line on a desktop and under the words on a phone.
 */
function ReturnButton({ testId, about = '', onClick, children }: { testId: string; about?: string; onClick: () => void; children?: ReactNode }) {
  useLanguage();
  return (
    <button
      type="button"
      data-testid={testId}
      aria-label={about ? `${CALL_HEADER_COPY.returnToCall}: ${about}` : CALL_HEADER_COPY.returnToCall}
      onClick={onClick}
      className="flex min-h-12 min-w-0 flex-1 items-center gap-3 self-stretch py-1 pl-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
    >
      <ArrowLeft className="h-6 w-6 shrink-0" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-4">
        <span className="shrink-0 whitespace-nowrap font-semibold">{CALL_HEADER_COPY.returnToCall}</span>
        {children}
      </span>
    </button>
  );
}

/** The bar with the way back alone, for the principle screen once the call has ended under it (P1863). */
export function CallReturnBar({ testId, name, onReturn }: { testId: string; name?: string; onReturn: () => void }) {
  return (
    <div className={`${ROW} shrink-0`}>
      <ReturnButton testId={testId} about={name} onClick={onReturn}>
        {name && <span className="truncate pr-4 text-xs font-medium sm:text-sm sm:font-normal">{name}</span>}
      </ReturnButton>
    </div>
  );
}

/** `onReturn`: what pressing the way back does; the bar returns to the call screen, the principle overlay closes itself.
 *  `fallback`: drawn where the strip has nothing to show (a call that ended), so the overlay keeps a way back. */
function Strip({ ctx, chats, onReturn, fallback = null }: { ctx: CallContextValue; chats: readonly ChatSummary[]; onReturn?: () => void; fallback?: ReactNode }) {
  useLanguage();
  const now = useNow(true);
  const model = screenModel(ctx, chats, now);
  const transcribing = useCallBarTranscribing(ctx);
  const waiting = useHostWaiting().count; // P1825 §5: the host's count, so a knock shows while the call is minimised
  if (!stripDraws(model)) return <>{fallback}</>;
  const ringing = model.mode === 'ringing' || model.mode === 'outcome';
  const waitingText = waiting > 0 ? pillWaitingText(waiting) : '';
  const liveText = transcribing && !ringing ? ` · ${SHORT.running}` : '';
  // Pressing the pill while someone waits opens the full call on People; otherwise as before.
  const openCall = () => {
    if (waiting > 0) requestPeopleOpen();
    ctx.setScreenOpen(true);
  };
  return (
    <div data-testid="call-bar">
      <div className={`${ROW} pr-4`}>
        <ReturnButton testId="call-bar-return" about={`${model.name}${liveText}${waitingText}`} onClick={onReturn ?? openCall}>
          {/* The name is cut first. The status and "N waiting" are never cut: they take a second line once the name is down to
              its last letters, not before (hence shrink-0 with a limit: an item allowed to shrink wraps at the first pixel). */}
          <span data-testid="call-bar-label" className="flex w-full min-w-0 text-xs font-medium sm:w-auto sm:flex-1 sm:text-sm sm:font-normal">
            <span className="min-w-0 truncate">{model.name}</span>
            <span className="flex max-w-[calc(100%-3ch)] shrink-0 flex-wrap">
              {model.status && <span data-testid="call-bar-status" className="shrink-0 whitespace-pre tabular-nums">{` · ${model.status}`}</span>}
              {liveText && <span data-testid="call-bar-live" className="shrink-0 whitespace-pre">{liveText}</span>}
              {waitingText && <span data-testid="call-bar-waiting" className="shrink-0 whitespace-pre tabular-nums">{waitingText}</span>}
            </span>
          </span>
        </ReturnButton>
        <StripControls ctx={ctx} model={model} ringing={ringing} />
      </div>
      <HostMutedLine call={ringing ? { hostMuted: false, muted: false } : ctx.call} testId="call-bar-host-muted" className="px-4 pb-2 text-xs sm:text-sm" />
      {/* Stays mounted, so someone starting to transcribe is said, with their name (review round 15, Codex 5). */}
      <LiveSessionAnnouncer name={!ringing ? ctx.live?.starterName ?? null : null} />
    </div>
  );
}

/** The same strip (timer, Mute, Leave) for a full-screen layer that sits over the call screen (P1725 UAT 3).
 *  Renders `fallback` where there is no call context (a bare render) or nothing to show. */
export function CallStrip({ onReturn, fallback = null }: { onReturn: () => void; fallback?: ReactNode }) {
  const ctx = useRoomCall();
  const chat = useContext(ChatContext);
  if (!ctx || !chat) return <>{fallback}</>;
  return <Strip ctx={ctx} chats={chat.chats} onReturn={onReturn} fallback={fallback} />;
}

export function CallBar() {
  useLanguage();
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
    const found = chat.chats.find((c) => c.conversationId === lastChat);
    const name = chatName(found);
    return (
      <div data-testid="call-bar">
        <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 border-b bg-muted/40 px-4 py-1 text-sm">
          <p role="alert" data-testid="call-bar-end-message" className="min-w-0 flex-1">
            <span className="font-medium">{name}: </span>
            {endMessage(call.failure, ctx.endReason, !!found && !ctx.held, ctx.removedByHost === true)}
          </p>
          <LostRejoin ctx={ctx} />
          <RemovedRejoin ctx={ctx} testId="call-bar-removed-rejoin" />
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
  useLanguage();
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
