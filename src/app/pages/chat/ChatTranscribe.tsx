/**
 * @file ChatTranscribe.tsx
 * @description P1604: transcription from a chat. The header's "Transcribe" icon (P1711) and the live-session line
 * ("{name} is transcribing", Join). A tap starts at once in every chat, the Mirror included (P1722: no explanation box;
 * the server still records consent on the start). Starting and joining are the same start: the server finds the chat's
 * one open room or opens it (a second tap while one is live joins it, session rule 1).
 */
import { useLanguage } from '@/i18n/use-language';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { Clock, Mic, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { startVisiblePoll } from '@/lib/visible-poll';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from './chat-kit';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { capturingInChat, startingInChat } from '@/app/contexts/capture-in-chat';
import { noteChatTranscribeStart, withdrawCallTranscribeStart } from '@/app/contexts/use-call-end-notices';
import { getChatLiveTranscription, type ChatLiveTranscription } from '@/app/data/chat-live-transcription';
import { oneReadAtATime } from '@/lib/one-read-at-a-time';
import { getChatTranscriptionProcessing } from '@/app/data/room-transcription-state';
import type { ChatSummary } from '@/app/data/chat-service';
import { LIVE_SESSION_JOIN, TRANSCRIBE_MENU_LABEL, TRANSCRIBE_STARTING, TRANSCRIPT_FAILED, TRANSCRIPT_PREPARING, TRANSCRIPT_PROCESSING } from '@/app/components/session/capture-copy';
import { LiveSessionAnnouncer, LiveSessionText } from '@/app/components/session/LiveSessionText';
import { useRoomCall, callBusy } from '@/app/contexts/call-context';
import { reportStartFailure, useAutoTranscribe, type AutoJoinRoom } from '@/app/contexts/call-auto-transcribe';
import { useStoppedHere } from '@/app/contexts/my-stops';
import { peopleOfCall } from '@/app/contexts/who-transcribes';
import { isIOSDevice } from '@/lib/device/is-ios';
import { cachedOffer, subscribeOfferAnswers } from './call/call-offer-reads';

/** How often the live-session line re-reads while the chat is open. */
const LIVE_POLL_MS = 15_000;

/** P1711 (founder, 2026-11-26): Transcribe is a blue icon in the chat's header beside Call and Video, no longer in the three-dot
 *  menu. While a start is in flight it is disabled and busy (P1722). */
export function TranscribeHeaderButton({ onTranscribe, busy = false }: { onTranscribe?: () => void; busy?: boolean }) {
  useLanguage();
  if (!onTranscribe) return null;
  return (
    <button
      type="button"
      data-testid="chat-transcribe-item"
      aria-label={TRANSCRIBE_MENU_LABEL}
      title={TRANSCRIBE_MENU_LABEL}
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={onTranscribe}
      className={cn('flex h-11 min-h-11 w-11 shrink-0 items-center justify-center rounded-full text-blue-700 disabled:opacity-60', HOVER, FOCUS_RING)}
    >
      <Mic className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

/** The live session and the sessions whose text is still coming, read together on ONE poll (never faster than LIVE_POLL_MS). */
interface ChatTranscribeState {
  live: ChatLiveTranscription | null;
  /** The state of this person's newest unfinished session here: processing beats preparing beats failed (the clean text may still arrive). */
  pending: 'processing' | 'preparing' | 'failed' | null;
}

/** Re-read when the capture starts, stops or changes room: the line must not lag behind what the person just did. */
function useChatTranscribeState(conversationId: string, enabled: boolean, phase: string, roomId: string | null): ChatTranscribeState {
  // The answer carries the chat it was read for, so a chat opened in place of another never shows the other's line while
  // its own first read is out (review round 35, from Gemini 4).
  const [state, setState] = useState<(ChatTranscribeState & { key: string }) | null>(null);
  useEffect(() => {
    if (!enabled) return;
    // One request open at a time per read, cancelled after its deadline or when this effect re-runs, as the call's own read
    // does (P1711 review round 34, Gemini 2 and Codex 2; metered-services rule 4): a stalled connection does not pile up
    // requests. This replaces round 17's (Codex 3) newest-answer-wins order, since reads no longer overlap. The two reads
    // apply their answers apart, so one that stalls never throws away the other's (round 35, Codex 1).
    const keep = (patch: Partial<ChatTranscribeState>) => setState((s) => ({
      ...(s?.key === conversationId ? s : { live: null, pending: null }),
      ...patch,
      key: conversationId,
    }));
    const readers = [
      // A failed read rejects and changes nothing, so a "someone is transcribing" line stays up through one bad read, as the
      // call's own read does (round 36, Gemini 2; the call's since round 3, Codex 2).
      oneReadAtATime((signal) => getChatLiveTranscription(conversationId, { signal, throwOnError: true }), (live) => keep({ live }), 'the chat transcribing line read'),
      oneReadAtATime(
        // A failed read keeps the preparing line that was showing, as the live read does (round 36, Codex 1).
        (signal) => getChatTranscriptionProcessing(conversationId, { signal, throwOnError: true }),
        (rows) => keep({ pending: rows.some((r) => r.state === 'processing') ? 'processing' : rows.some((r) => r.state === 'preparing') ? 'preparing' : rows.length > 0 ? 'failed' : null }),
        'the chat transcript-preparing read',
      ),
    ];
    const readAll = () => readers.forEach((r) => r.read());
    // P1711 review round 13 (Codex 2, Gemini 2): a hidden tab reads nothing now; the poll reads once when it is shown.
    if (document.visibilityState !== 'hidden') readAll();
    const stop = startVisiblePoll(readAll, LIVE_POLL_MS);   // nothing while the tab is hidden; one read the moment it is visible
    return () => {
      readers.forEach((r) => r.cancel());
      stop();
    };
  }, [conversationId, enabled, phase, roomId]);
  return enabled && state?.key === conversationId ? { live: state.live, pending: state.pending } : { live: null, pending: null };
}

/** Is this person already recording in this chat, whether the capture knows the chat or only its event (started from the event page)? */
const recordingHere = (capture: Parameters<typeof capturingInChat>[0], chat: ChatSummary) => capturingInChat(capture, chat.conversationId, chat.event?.id ?? null);

/** Opens the chat's room and starts this person's capture; a second tap while one start is in flight does nothing. */
function useStartInChat(chat: ChatSummary) {
  const { user } = useAuth();
  const capture = useRoomCapture();
  const starting = useRef(false);
  const [pressed, setBusy] = useState(false);
  // A start in this chat begun elsewhere (the call screen's Transcribe) is underway too: pressed again here it would ask for a
  // second join mid-start and say the first was stopped (review round 109, Gemini merge 1).
  const startingHere = startingInChat(capture, chat.conversationId, chat.event?.id ?? null);
  const busy = pressed || startingHere;
  /** Resolves true once this person's capture started. `auto`: the call's own join of the room someone else started. It joins
   *  exactly that room, which the server refuses once it has ended, so a stale read never opens a new room for this person
   *  alone; and only a microphone that would not open is told (review round 114, from GLM 7). */
  const start = useCallback(async (auto?: AutoJoinRoom): Promise<boolean> => {
    if (!user || starting.current || startingHere) return false;
    starting.current = true;
    setBusy(true);
    // During this chat's call, a start from the chat or the call screen stops with the call (P1711 review round 7, Codex 3).
    noteChatTranscribeStart(chat.conversationId);
    try {
      // an event chat names its event: recording that event's room from the event page is then the same place
      const eventId = chat.kind === 'event' ? chat.event?.id ?? null : null;
      const result = await capture.startCapture({
        eventId,
        conversationId: chat.conversationId,
        displayName: user.name || user.email || 'Participant', // i18n-ignore: saved as the name
        ...(auto && { room: { id: auto.roomId, code: auto.roomCode, eventId, conversationId: chat.conversationId, roomCreatedAt: auto.createdAt } }),
      });
      if (!result.started) {
        withdrawCallTranscribeStart(chat.conversationId); // nothing is coming, so a later start is not the call's (P1711)
        reportStartFailure(!!auto, result.reason, toast.error);
      }
      return result.started;
    } catch {
      withdrawCallTranscribeStart(chat.conversationId);
      reportStartFailure(!!auto, undefined, toast.error);   // a start that threw (round 119, Codex 6)
      return false;
    } finally {
      starting.current = false;
      setBusy(false);
    }
  }, [user, capture, startingHere, chat.conversationId, chat.kind, chat.event?.id]);
  return { start, busy, enabled: !!user };
}

/** P1725 (founder, 2026-12-02): while a call runs in a group or event chat the header's "Join call" is the one join; the
 *  live-session line stays as information. Outside a call (a transcription-only chat) its Join is the way in. */
function useCallRunsHere(chat: ChatSummary): boolean {
  const ctx = useRoomCall();
  // Review round 27 (Gemini, Codex): the header's answer can land after this line has drawn; re-render when it does.
  const [, answered] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeOfferAnswers(answered), []);
  if (chat.kind === 'dm' || chat.kind === 'mirror' || !ctx) return false;
  // Review (Codex): only when the header shows its call button (not on iOS, and only with the call offered here), which
  // reads the same cached answer; otherwise this line's Join stays, or the person would have no way in.
  if (isIOSDevice() || cachedOffer(chat.conversationId, ctx.account) !== true) return false;
  return ctx.running.has(chat.conversationId);
}

/** Wraps the chat's header: gives it the transcribe action and its busy state, and renders the live-session line.
 *  `paused`: the chat is covered (a phone thread over it), so its line is not read; the call bar reads it then (P1711 review
 *  round 12, Codex 6). It reads once when uncovered. */
export function ChatTranscribe({ chat, children, paused = false }: { chat: ChatSummary; children: (onTranscribe: (() => void) | undefined, busy: boolean) => ReactNode; paused?: boolean }) {
  useLanguage();
  const capture = useRoomCapture();
  const { start, busy, enabled } = useStartInChat(chat);
  const callRunning = useCallRunsHere(chat);
  const { live, pending } = useChatTranscribeState(chat.conversationId, enabled && !paused, capture.phase, capture.roomId);

  const stoppedHere = useStoppedHere(live?.roomId);   // no Join for a transcript this person just stopped (my-stops.ts)
  const showLine = enabled && live !== null && !live.iAmRecording && !recordingHere(capture, chat) && !stoppedHere;
  return (
    <>
      {children(enabled ? () => void start() : undefined, busy)}
      <LiveSessionAnnouncer name={showLine && live ? live.starterName : null} />
      {showLine && (
        <div className="flex min-h-11 shrink-0 items-center gap-3 border-b bg-muted/40 px-3 text-sm" data-testid="chat-live-session">
          <LiveSessionText name={live.starterName} className="flex-1" />
          {!callRunning && (
            <Button variant="outline" className="min-h-11" disabled={busy} aria-busy={busy || undefined} onClick={() => void start()}>
              {busy ? TRANSCRIBE_STARTING : LIVE_SESSION_JOIN}
            </Button>
          )}
        </div>
      )}
      {pending && (
        // P1604 founder live test: after Stop and until the text is ready, say where the thread will appear. A still mark (no
        // spinner outside a control, P1586) and a 44px line, like the live line above it.
        <div className="flex min-h-11 shrink-0 items-center gap-2 border-b bg-muted/40 px-3 text-sm text-muted-foreground" data-testid="chat-transcription-state">
          {pending === 'failed' ? <XCircle className="h-4 w-4 flex-shrink-0" aria-hidden="true" /> : <Clock className="h-4 w-4 flex-shrink-0" aria-hidden="true" />}
          <span className="min-w-0 truncate">{pending === 'failed' ? TRANSCRIPT_FAILED : pending === 'preparing' ? TRANSCRIPT_PREPARING : TRANSCRIPT_PROCESSING}</span>
        </div>
      )}
    </>
  );
}

/** P1711 (founder, 2026-11-27): during this chat's call, a transcript someone else started is joined automatically, and
 *  someone recording with this person stopping stops this person too. Mounted once, by the call (CallAutoTranscribe), and
 *  read from the call's own live read only (review round 115, Gemini 2 and 3). */
export function CallAutoTranscribePart({ chat }: { chat: ChatSummary }) {
  useLanguage();
  const ctx = useRoomCall();
  const { user } = useAuth();
  const capture = useRoomCapture();
  const { start, busy, enabled } = useStartInChat(chat);
  const inCall = enabled && !!ctx && ctx.conversationId === chat.conversationId && callBusy(ctx.call.status) && ctx.call.status !== 'leaving' && ctx.call.status !== 'joining';
  const { roomId, endMyCapture } = capture;
  const stop = useCallback(() => {
    if (roomId) endMyCapture(roomId).catch((err) => console.error('[calls] stopping with the others failed:', err));
  }, [roomId, endMyCapture]);
  // Who is in the call (the call's identity is the profile id): only their recordings are joined and only their stops count
  // (review round 117, Codex 3). A stable list, so the hook's effects do not re-run on every render of the call.
  // P1908: in whichever breakout room they are, as one start or stop is for all of them.
  const everyone = inCall && ctx ? peopleOfCall(ctx.call.tiles, ctx.breakouts) : [];
  // JSON, so no character in a name can split it wrongly (review round 118, GLM 3).
  const peopleKey = JSON.stringify(everyone.map((p) => [p.id, p.name]));
  const people = useMemo(() => (JSON.parse(peopleKey) as [string, string][]).map(([id, name]) => ({ id, name })), [peopleKey]);
  const here = recordingHere(capture, chat);
  // Any capture or room seat under way elsewhere: joining would end it first (review round 116, Codex 3).
  const elsewhere = !here && capture.phase !== 'idle';
  useAutoTranscribe({
    inCall, live: ctx?.live, people, reconnecting: ctx?.call.status === 'reconnecting', me: user?.id ?? null, myRoomId: here ? capture.roomId : null, recordingElsewhere: elsewhere,
    micLost: !!ctx?.call.micLost, muted: !!ctx?.call.muted, starting: busy, start, stop,
  });
  return null;
}

/** Hands the latest transcribe action up as one stable function, so the caller's state never changes on our re-renders. */
function ReportAction({ ask, onAction }: { ask: (() => void) | undefined; onAction: (ask: (() => void) | undefined) => void }) {
  const latest = useRef(ask);
  useEffect(() => {
    latest.current = ask;
  });
  const available = !!ask;
  useEffect(() => {
    onAction(available ? () => latest.current?.() : undefined);
    return () => onAction(undefined);
  }, [available, onAction]);
  return null;
}

/** P1711 (founder, 2026-11-26): the call screen's Transcribe and Join. It does not wrap the screen: the screen (its video
 *  included) stays mounted while this code loads, and the action arrives through `onAction`. Its own lines are not drawn
 *  (`paused`): the call screen shows the transcribing line itself, on its dark header. */
export function ChatTranscribeAction({ chat, onAction }: { chat: ChatSummary; onAction: (ask: (() => void) | undefined) => void }) {
  return (
    <ChatTranscribe chat={chat} paused>
      {(ask) => <ReportAction ask={ask} onAction={onAction} />}
    </ChatTranscribe>
  );
}
