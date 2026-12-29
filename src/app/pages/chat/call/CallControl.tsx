/**
 * @file CallControl.tsx
 * @description P1711: the call buttons in a chat's header. Hidden for the mirror, on iOS (D13) and where the person may not
 * call. Direct chats: Call and Video call, which ring (D22). Groups and events: Call or Join call (D25). In this chat's
 * call: Return to call (D24). In a call elsewhere: Switch to this call.
 */
import { useLanguage } from '@/i18n/use-language';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Phone, Video } from 'lucide-react';
import { cn } from '@/lib/utils';
import { callBusy, useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import type { ChatSummary } from '@/app/data/chat-service';
import { isIOSDevice } from '@/lib/device/is-ios';
import { whenVisible } from '@/lib/visible-poll';
import { PRIMARY_ACTION_ATTR, usePrimaryActionWatch } from '@/lib/offscreen-action-detector';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { useChat } from '../chat-state';
import { cachedOffer, offerNoExpiresIn, readOffer, retryOffer } from './call-offer-reads';
import { ROOM_CALL_COPY } from './call-room-copy';
import { CALL_HEADER_COPY } from './call-screen-copy';

type Subscribe = ReturnType<typeof useChat>['subscribe'];

/** May this person call here: read per chat and account, a "yes" kept for the page and a "no" for 10 minutes (call-offer-reads.ts, which owns the
 *  read limits); false until answered. The answer is the signed-in person's own (review round 14, GLM 6).
 *  Review round 12 (Codex 4): a chat opened in a hidden tab reads when the tab is shown (metered-services rule 3).
 *  Round 15: nothing is read while a thread covers the chat, and a settled answer is kept (Codex 2); a read that failed
 *  is tried again on the chat's next resync (Gemini 3), or when the chat is uncovered (round 16, Opus L2). A read already
 *  sent is never dropped: its answer is kept for the chat and account whatever is on screen when it lands. */
function useCallOffered(conversationId: string, account: string | null, enabled: boolean, paused: boolean, subscribe: Subscribe): boolean {
  const [tick, rerender] = useState(0);
  const answer = cachedOffer(conversationId, account);
  const settled = answer === true || answer === false;
  const failed = answer === null;
  const active = enabled && !paused;
  useEffect(() => {
    if (!active || settled || failed) return;
    let shown = true;
    // Waiting for a visible tab is cancelled on cleanup; a read already sent is not (its answer is kept above).
    const stopWaiting = whenVisible(() => {
      void readOffer(conversationId, account).then(() => {
        if (shown) rerender((n) => n + 1);
      });
    });
    return () => {
      shown = false;
      stopWaiting();
    };
  }, [conversationId, account, active, settled, failed]);
  // Only once its wait has passed (round 17); clears only this chat's and account's failed answer (round 16, Gemini 2).
  const retry = useCallback(() => {
    if (retryOffer(conversationId, account)) rerender((n) => n + 1);
  }, [conversationId, account]);
  useEffect(() => {
    if (!active || !failed) return;
    // Clearing the failure starts the read above again; a burst of resyncs clears it once.
    return subscribe((e) => {
      if (e.type === 'resync') retry();
    });
  }, [active, failed, subscribe, retry]);
  // Review round 21 (Codex 5, Gemini 4): a "no" is read again when it expires, even while the chat stays open. Round 22
  // (Opus 3): `tick` re-arms it, so a coarse clock that still reads "no" when the timer fires gets another short wait.
  useEffect(() => {
    const ms = active && answer === false ? offerNoExpiresIn(conversationId, account) : null;
    if (ms === null) return;
    // At least 50 ms (round 23, Gemini 3): a clock in 100 ms steps would otherwise re-arm every millisecond until it moves.
    const t = setTimeout(() => rerender((n) => n + 1), Math.max(50, ms + 1));
    return () => clearTimeout(t);
  }, [conversationId, account, active, answer, tick]);
  const wasPaused = useRef(paused);
  useEffect(() => {
    const uncovered = wasPaused.current && !paused;
    wasPaused.current = paused;
    if (uncovered && failed) retry();
  }, [paused, failed, retry]);
  return answer === true;
}

/** Resyncs closer together than this make one running-call read now and, if more arrive inside the gap, one more when it
 *  has passed: returning to a tab fires both focus and visibility (review round 14, GLM 2), and a reconnect just after a
 *  read must still be read (round 14, Opus L3). The chat's 60-second safety poll is well past it. */
const RESYNC_GAP_MS = 2_000;

/** Outside the call provider (a page or test that does not mount it) there is no control, and no chat provider is read.
 *  `paused`: a phone thread covers the chat, so its running call is not read; uncovered, it reads once (round 14, Codex 6). */
export function CallControl({ chat, paused = false }: { chat: ChatSummary; paused?: boolean }) {
  const ctx = useRoomCall();
  return ctx ? <CallControlButton chat={chat} ctx={ctx} paused={paused} /> : null;
}

const CALL_CONTROL_ACTIONS = ['call-control'] as const;

/** P1830: the Call / Join call / Switch button renders (not the return-to-call or ringing state). */
function callControlShown(ctx: CallContextValue, id: string): boolean {
  return !(ctx.conversationId === id && callBusy(ctx.call.status)) && ctx.direct.outgoing?.conversationId !== id;
}

function CallControlButton({ chat, ctx, paused }: { chat: ChatSummary; ctx: CallContextValue; paused: boolean }) {
  useLanguage();
  const { subscribe } = useChat();
  const id = chat.conversationId;
  const readChat = ctx.readChat;
  const eligible = chat.kind !== 'mirror' && !isIOSDevice();
  const offered = useCallOffered(id, ctx.account, eligible, paused, subscribe);
  // P1830: '/chats/*' is the chat home's route pattern in App.tsx, never the live path.
  usePrimaryActionWatch('chat-call-control', '/chats/*', CALL_CONTROL_ACTIONS, eligible && offered && callControlShown(ctx, id));

  // The running-call read waits for a visible tab too (review round 12, Codex 4); repeated resyncs while hidden make one read.
  // Round 14 (GLM 3): nothing is read until the call is offered here, since without the offer there is no control.
  useEffect(() => {
    if (!eligible || !offered || paused) return;
    let waiting: (() => void) | null = null;
    let trailing: ReturnType<typeof setTimeout> | null = null;
    let last = -Infinity;
    // A clock that never goes back (review round 15, Opus L2): a wall clock set back would hold reads for that long.
    const readNow = () => {
      if (trailing) clearTimeout(trailing);
      trailing = null;
      last = performance.now();
      readChat(id);
    };
    const read = () => {
      if (waiting) return;
      // Review round 13 (Opus M1): whenVisible runs at once in a visible tab and returns a no-op; keeping that no-op as
      // `waiting` blocked every later resync. Only a real wait for the tab is kept.
      if (document.visibilityState !== 'hidden') {
        const wait = RESYNC_GAP_MS - (performance.now() - last);
        if (wait <= 0) readNow();
        else trailing ??= setTimeout(() => {
          trailing = null;
          read();
        }, wait);
        return;
      }
      waiting = whenVisible(() => {
        waiting = null;
        read(); // back in a visible tab, so the gap applies (review round 15, Codex 3)
      });
    };
    read();
    const unsubscribe = subscribe((e) => {
      if (e.type === 'resync') read();
    });
    return () => {
      unsubscribe();
      waiting?.();
      if (trailing) clearTimeout(trailing);
    };
  }, [readChat, eligible, offered, paused, id, subscribe]);

  if (!eligible || !offered) return null;
  const mine = ctx.conversationId === id && callBusy(ctx.call.status);
  const ringingHere = ctx.direct.outgoing?.conversationId === id;
  // D24: in this chat's call (or ringing from it): one button back to the call screen.
  if (mine || ringingHere) {
    return (
      <HeaderButton testId="chat-call-return" kind="return" label={CALL_HEADER_COPY.returnToCall} showLabel onClick={() => ctx.setScreenOpen(true)}>
        <Phone className="h-5 w-5" aria-hidden="true" />
      </HeaderButton>
    );
  }
  const busyElsewhere = callBusy(ctx.call.status) || ctx.direct.outgoing !== null;
  if (chat.kind === 'dm') {
    // D22: a direct chat rings the other person: Call and Video call. In another call, Call reads "Switch to this call".
    return (
      <div className="flex shrink-0 items-center">
        <HeaderButton testId="chat-call-control" kind={busyElsewhere ? 'switch' : 'call'} label={busyElsewhere ? ROOM_CALL_COPY.switchToThis : CALL_HEADER_COPY.call} onClick={() => ctx.ring(id, false)}>
          <Phone className="h-5 w-5" aria-hidden="true" />
        </HeaderButton>
        <HeaderButton testId="chat-call-video" kind="video" label={CALL_HEADER_COPY.videoCall} onClick={() => ctx.ring(id, true)}>
          <Video className="h-5 w-5" aria-hidden="true" />
        </HeaderButton>
      </div>
    );
  }
  // D25: groups and events ring nobody; the call starts or joins.
  const kind = busyElsewhere ? 'switch' : ctx.running.has(id) ? 'join' : 'call';
  const label = kind === 'switch' ? ROOM_CALL_COPY.switchToThis : kind === 'join' ? ROOM_CALL_COPY.joinCall : ROOM_CALL_COPY.call;
  return (
    <HeaderButton testId="chat-call-control" kind={kind} label={label} showLabel onClick={() => void ctx.start(id)}>
      <Phone className="h-5 w-5" aria-hidden="true" />
    </HeaderButton>
  );
}

/** A header call button: an icon, with its label beside it from 640 px when `showLabel` (always named for screen readers). */
function HeaderButton({ testId, kind, label, showLabel = false, onClick, children }: { testId: string; kind: string; label: string; showLabel?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      data-testid={testId}
      data-label={kind}
      {...(testId === 'chat-call-control' ? { [PRIMARY_ACTION_ATTR]: 'call-control' } : {})}
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn('flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full px-3 text-sm font-medium text-blue-700', HOVER, FOCUS_RING)}
    >
      {children}
      {showLabel && <span className="hidden sm:inline">{label}</span>}
    </button>
  );
}
