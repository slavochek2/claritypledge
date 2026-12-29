/**
 * @file transcript-ready-watcher.tsx
 * @description P1604 (founder final look): after Stop, when the transcript turns ready and the person is somewhere else in the app, a
 * toast "Transcript ready" with an Open action to the thread. No push, no email. Polls only while a room is being watched, at the
 * same pace as the chat's waiting line. Inside the chat itself the waiting line going away is the signal, so no toast there.
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { startVisiblePoll } from '@/lib/visible-poll';
import { withDeadline } from '@/lib/with-deadline';
import { getMyRoomStates } from '@/app/data/room-transcription-state';
import { isTranscriptPending } from '@/app/data/transcript-pending';
import { readRoomEnds } from '@/app/data/transcribe-capture-status';
import { getMyTranscriptThread } from '@/app/data/transcript-thread';
import { parseChatRoute } from '@/app/pages/chat/chat-route';
import {
  forgetTranscript, readWatched, THREAD_LOOKUP_DEADLINE_MS, TRANSCRIPT_READY_OPEN, TRANSCRIPT_READY_TOAST, WATCH_BACKOFF_MAX_TICKS,
  WATCH_CHECK_DEADLINE_MS, WATCH_POLL_MS,
} from './transcript-watch';

const hidden = () => document.visibilityState === 'hidden';

export function TranscriptReadyWatcher() {
  useLanguage();
  const { user } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const here = parseChatRoute(pathname).conversationId;
  // Read when the toast is due, not inputs of the poll: moving between pages keeps one poll and one check in flight
  // (P1711 review round 22, Codex 6 and Gemini 3).
  const at = useRef({ here, navigate });
  useEffect(() => { at.current = { here, navigate }; }, [here, navigate]);

  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    let running = false;
    // Rooms the room read found ended at an earlier check. A room that ends between this check's status read and its room
    // read may have just queued its transcript, so its earlier `none` is not final: it is let go only once it was already
    // ended before a status read (review round 23, Codex 2).
    const endedBefore = new Set<string>();
    // A lookup only starts from a check still live (review round 23, Gemini 1: a check given up sends nothing more). Its
    // answer is used even if that check has since been given up, since telling sends no request; dropping it would send the
    // lookup again next check (review round 26, Codex 1).
    // A lookup's answer is kept for its room until the toast is shown, so a toast held back because the tab was hidden
    // sends no second lookup (review round 30, Codex 3). A lookup that failed is not kept: the next check asks again
    // rather than show a toast that cannot open the thread (round 31, Gemini 2 and 5).
    const found = new Map<string, Awaited<ReturnType<typeof getMyTranscriptThread>>>();
    /** Answers whether the lookup failed, so the check backs off before it is asked again (round 32, Codex 2). */
    const tell = async (roomId: string): Promise<boolean> => {
      // A failed or unanswered lookup answers null: the toast opens session history (review round 25, Codex 1).
      // A failed read rejects, so only the server's own answer is kept (round 32, Gemini 1).
      let failed = false;
      const thread = found.has(roomId) ? (found.get(roomId) ?? null) : await withDeadline(getMyTranscriptThread(roomId, { throwOnError: true }),
        THREAD_LOOKUP_DEADLINE_MS, 'the transcript thread lookup').then((t) => { found.set(roomId, t); return t; }, () => { failed = true; return null; });
      // Signed out, gone or the tab hidden meanwhile: the watch stays and a later visible check tells (P1711 review round 21,
      // Codex 2; round 23, Gemini 2). Only the check that lets the watch go tells, so two checks tell once.
      if (cancelled || hidden() || !forgetTranscript(roomId, userId)) return failed;
      found.delete(roomId);
      if (thread && thread.conversationId === at.current.here) return failed;
      const target = thread ? `/chats/c/${thread.conversationId}/t/${thread.rootMessageId}` : '/sessions';
      toast(TRANSCRIPT_READY_TOAST, { action: { label: TRANSCRIPT_READY_OPEN, onClick: () => at.current.navigate(target) } });
      return failed;
    };
    // heard: the server answered for every room it was asked about, which alone ends a backoff (review round 27, Gemini 2;
    // round 29, Codex 2). failed: a read failed, which backs off like a check given up (round 27, Codex 1; round 28,
    // Gemini 1 and 2). idle: nothing judged.
    const check = async (run: { live: boolean }): Promise<'heard' | 'idle' | 'failed'> => {
      const watched = readWatched(userId);
      // An answer kept for a room no longer watched (it expired, or another tab let it go) is dropped (round 32, Gemini 5
      // and Codex 3), and so is its earlier room read (round 33, Gemini 1).
      const ids = new Set(watched.map((w) => w.roomId));
      [...found.keys()].filter((roomId) => !ids.has(roomId)).forEach((roomId) => found.delete(roomId));
      [...endedBefore].filter((roomId) => !ids.has(roomId)).forEach((roomId) => endedBefore.delete(roomId));
      if (watched.length === 0) return 'idle';
      const states = await getMyRoomStates(watched.map((w) => w.roomId));
      if (cancelled || !run.live) return 'idle';
      // processing: still waiting. An answer that arrives after the tab was hidden sends no follow-up read, and the next
      // visible tick reads again; a failed room needs no read and is let go now (metered-services rule 3; P1711 review
      // rounds 19 and 20, now that a hang-up's Stop watches too).
      const settled = watched.map(({ roomId }) => ({ roomId, state: states.get(roomId)?.state }))
        .filter(({ state }) => !isTranscriptPending(state) && (state === 'failed' || !hidden()));
      // A ready room needs no room read, so its lookup starts now, beside that read, and a slow read holds back no toast
      // (review round 25, Codex 3). Lookups go side by side, so one that stalls holds back no other (round 24, Codex 1).
      const told = Promise.all(settled.filter(({ state }) => state === 'ready').map(({ roomId }) => tell(roomId)));
      // A failed room needs no room read either: let go now (the chat says so), not after a slow read (round 26, Codex 3).
      settled.filter(({ state }) => state === 'failed').forEach(({ roomId }) => forgetTranscript(roomId, userId));
      // none is also what a room that is still LIVE reads (A stopped, B continues): keep waiting while it is open. No answer
      // is a failed read, or a room the person can no longer see: kept unless the room read finds it gone. One read for all
      // of them (round 21, Codex 1; round 22, Codex 1).
      const unsure = settled.filter(({ state }) => state === 'none' || state === undefined).map(({ roomId }) => roomId);
      const ends = unsure.length > 0 ? await readRoomEnds(unsure).catch(() => null) : null;
      if (!cancelled && run.live) {
        for (const { roomId, state } of settled) {
          if (ends?.gone.has(roomId) || (state === 'none' && endedBefore.has(roomId))) forgetTranscript(roomId, userId);
        }
        ends?.ended.forEach((roomId) => endedBefore.add(roomId));
      }
      const lookupFailed = (await told).some(Boolean);
      // The status read answers a failure as no rows, so no rows at all is a failure (a room the person can no longer
      // see gains nothing from being asked every tick either), and so is a room read that failed (review round 28, Gemini
      // 1 and 2). Answered while hidden too: it backs off, so the return to the tab does not ask again at once (round 29,
      // Gemini 2). A room left for a visible check because the tab was hidden was not read, so it ends no backoff
      // (round 29, Codex 2).
      // A thread lookup that failed or timed out backs off too, so a lookup kept waiting by a hidden tab is not asked again
      // at once on each return to it (round 32, Codex 2).
      if (states.size === 0 || (unsure.length > 0 && ends === null) || lookupFailed) return 'failed';
      return settled.length < watched.filter(({ roomId }) => !isTranscriptPending(states.get(roomId)?.state)).length ? 'idle' : 'heard';
    };
    // A check still out when the next tick comes (a slow read, or the return to the tab) is not doubled (round 21, Codex 2).
    // After a check given up or failed, no check starts before a time that doubles with each one in a row (round 26,
    // Codex 2). A time, not a count of ticks, so returning to the tab does not spend it (round 27, Codex 2, which
    // overrules round 27, Gemini 1: metered-services rule 4 over an immediate check on return).
    let stalls = 0;
    let resumeAt = 0;
    const backOff = () => {
      stalls += 1;
      resumeAt = Date.now() + (Math.min(2 ** stalls, WATCH_BACKOFF_MAX_TICKS) + Math.random()) * WATCH_POLL_MS;
    };
    const tick = () => {
      if (running || Date.now() < resumeAt) return;
      running = true;
      const run = { live: true };
      void withDeadline(check(run), WATCH_CHECK_DEADLINE_MS, 'the transcript-ready check')
        .then((result) => {
          if (result === 'heard') stalls = 0;
          else if (result === 'failed') backOff();
        })
        .catch((err) => {
          backOff();
          console.warn('[sessions] the transcript-ready check did not finish; a later tick checks again:', err);
        })
        .finally(() => { run.live = false; running = false; });
    };
    const stop = startVisiblePoll(tick, WATCH_POLL_MS);
    return () => { cancelled = true; stop(); };
  }, [userId]);

  return null;
}
