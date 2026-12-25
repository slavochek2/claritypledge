/**
 * @file use-outgoing-timers.ts
 * @description P1711 D19, D22: the caller's ringing call moves forward (Ringing…, then connect on the answer), closes at
 * the server's deadline with `expire`, and shows Declined for 3 seconds. Split from use-direct-call-flow.ts (review
 * round 4, quality ratchet); the effects run in the same order as before.
 */
import { useEffect } from 'react';
import type { CallState, ChatCall } from '@/app/data/chat-calls';
import { msUntilDeadline, type KnownCall } from './use-direct-calls';
import { owe, sendEnding, sendWithRetry, withdraw, withdrawStaleRing, type Ending, type LeftToRing, type Outgoing, type Owed, type Ref, type SetOutgoing } from './direct-call-shared';
import type { HeldMedia } from './use-held-media';
import { noteOwnCall } from './use-connected-sound';
import { whenVisible } from '@/lib/visible-poll';

const DECLINED_SHOW_MS = 3000;

interface Args {
  outgoing: Outgoing | null;
  calls: ReadonlyMap<string, KnownCall>;
  outRef: Ref<Outgoing | null>;
  directRef: Ref<string | null>;
  /** A call joined as another device's answer (D8); my own expired ring's answer is not one (review round 5l, Codex 4). */
  rejoined: Ref<string | null>;
  /** Owned by the flow, so a sign-out and a page close end it too (review round 5c, Gemini delta 2, GLM delta 1). */
  leftToRing: Ref<LeftToRing | null>;
  /** An expiry still out is sent again on page close or sign-out (review round 5e, Opus N8 residual). */
  ending: Ending;
  setOutgoing: SetOutgoing;
  connectTo: (callId: string, conversationId: string) => void;
  merge: (state: CallState) => void;
  /** The final row of a call this tab saw end (use-direct-calls), checked before a last-moment answer is joined. */
  endedCall: (callId: string) => ChatCall | undefined;
  media: Pick<HeldMedia, 'wantVideo' | 'releaseHeld' | 'takeMedia'>;
}

/** `owed`: a hang-up still out is sent again on page close or sign-out (review round 5m, Opus R2). */
export function useOutgoingTimers({ outgoing, calls, outRef, directRef, rejoined, leftToRing, ending, setOutgoing, connectTo, merge, endedCall, media }: Args, owed: Owed) {
  const { wantVideo, releaseHeld, takeMedia } = media;
  // Review round 5 (Opus delta L2): a last-moment answer left to a new ring in its chat is that ring's to take. If the
  // ring ends any other way (cancelled, refused, a failed request, another call), the answered call is ended, so the
  // other person does not wait alone. Review round 5l (Codex 1): a call a stale ring of mine rang may still be ringing,
  // so it is taken back (withdraw: cancel, or hang up once answered). Review round 5m (Codex 4): a hidden tab makes no
  // requests (metered rule 3), so the call stays held until the tab is shown; a page close or a sign-out ends it before.
  useEffect(() => {
    const left = leftToRing.current;
    if (!left || (outgoing?.phase === 'starting' && outgoing.conversationId === left.conversationId)) return;
    // Review round 5w (Gemini 1): a call the newer ring took (on screen or joined) is let go now, not when the tab is
    // shown: a hidden tab would otherwise still hold it, and cancel it on show, or on page close as well as hang it up.
    if (directRef.current === left.id || outgoing?.callId === left.id) return void (leftToRing.current = null);
    return whenVisible(() => {
      if (leftToRing.current !== left) return;
      leftToRing.current = null;
      // Review round 6c (Codex 2): a call this tab heard end meanwhile (the other person hung up) is over: nothing is sent.
      if (directRef.current === left.id || outgoing?.callId === left.id || endedCall(left.id)) return;
      if (left.unanswered) return void withdraw(left.id, ending, merge);
      // Review round 5m (Opus R2): the hang-up is owed while it is out, so a page close or a sign-out meanwhile sends it.
      // Review round 5n (Gemini 2): and only while owed: a page close, a sign-out or an account change takes it (takeOwed)
      // and sends it itself, so its retry is not sent a second time, nor in the next account's name.
      const settled = owe(owed, left.id);
      void sendWithRetry(left.id, 'hang_up', () => owed.has(left.id)).finally(settled);
    });
  }, [outgoing, directRef, leftToRing, ending, merge, owed, endedCall]);
  // The caller's ringing call moves forward: rang (Ringing…), answered (connect).
  const outCall = outgoing?.callId ? calls.get(outgoing.callId) : undefined;
  useEffect(() => {
    const out = outRef.current;
    if (!out || !outCall || out.callId !== outCall.call.id) return;
    if (out.phase !== 'calling' && out.phase !== 'ringing') return;
    if (outCall.call.answeredAt) connectTo(outCall.call.id, out.conversationId);
    else if (outCall.call.rangAt && out.phase === 'calling') setOutgoing({ ...out, phase: 'ringing' });
  }, [outCall, connectTo, outRef, setOutgoing]);

  // The caller's deadline (D19): at ring_until on the server's clock, close the ringing and send `expire`.
  const outDeadline = outCall ? msUntilDeadline(outCall) : null;
  const outPhase = outgoing?.phase;
  useEffect(() => {
    if (outDeadline === null || !outCall || (outPhase !== 'calling' && outPhase !== 'ringing')) return;
    const { id, startedAt } = outCall.call;
    const t = setTimeout(() => {
      const out = outRef.current;
      if (!out || out.callId !== id) return;
      // Review round 4 (Gemini 3): a camera turned on or off while ringing is what a last-moment answer connects with.
      const hadVideo = wantVideo.current;
      releaseHeld();
      // Review round 5u (Gemini 2): written through to the ref (the setter does it, round 5v), so a reply before the next
      // render reads No answer.
      setOutgoing({ ...out, phase: 'no_answer' });
      // A new ring in this chat: the server hands it this answered call, so it is not hung up (Opus 6; round 5, Opus M2).
      // Review round 5n (Codex 2, Gemini 4): a newer call already left to that ring (a stale ring's) is kept, as
      // withdrawStaleRing keeps the newer of two; this older one is ended instead of displacing it.
      const endUnlessRingTakes = () => {
        const now = outRef.current;
        const held = leftToRing.current;
        const newerHeld = !!held && held.id !== id && Date.parse(held.startedAt) > Date.parse(startedAt);
        if (!newerHeld && now && now.conversationId === out.conversationId && now.phase === 'starting') leftToRing.current = { id, conversationId: out.conversationId, startedAt };
        else return sendWithRetry(id, 'hang_up', () => ending.has(id));
      };
      // Answered in the last moment: the other person is waiting, so connect after all.
      const joinLateAnswer = async () => {
        const ok = await takeMedia(hadVideo, false, () => outRef.current?.callId === id && !endedCall(id));
        // Review round 5g (Gemini 1b, Codex 4): a sign-out or a page close during the prompt has ended this call itself.
        // Nothing more is done here, so no last-moment answer is left to the next account's ring.
        if (!ending.has(id)) return;
        // Review round 6b (Codex 2): the other person hung up during the microphone prompt: its media go, nothing is sent.
        // Review round 6d (Gemini 1): only media this answer got are let go here, since the held media are shared and an
        // Accept of another call may hold them; a camera prompt given up lets its own microphone go in takeMedia (6c, Codex 1).
        if (endedCall(id)) return void (ok && outRef.current?.callId === id && releaseHeld());
        // Review round 5 (Gemini delta 3): a microphone refused now means nobody here joins, so the call is ended.
        if (ok && outRef.current?.callId === id) connectTo(id, out.conversationId);
        // Review round 4 (Gemini 3): Close pressed while the media were taken: nobody here will join.
        else if (directRef.current !== id) await endUnlessRingTakes();
      };
      // Review round 5f (GLM 1; Codex on the N8 residual): what follows the reply runs while the expiry is still recorded,
      // so a page close or a sign-out during the microphone prompt or the hang-up still ends the call.
      void sendEnding(ending, id, 'expire', async (r) => {
        if (r.ok) merge(r.state);
        // Review round 5u (Gemini 1, Codex 1): sent early (this clock ahead of the server's), the expiry changed nothing and
        // the call still rings, while this tab shows No answer, whose Close sends nothing. It is taken back now, as a stale
        // ring reply is: Call pressed again in this chat keeps it (one call per chat), on screen or still out (round 5v,
        // Gemini 1 and 5).
        if (r.ok && r.status === 'ringing') return withdrawStaleRing(r, ending, merge, directRef, rejoined, outRef, leftToRing);
        // Review round 6b (Codex 2): an answered call whose end this tab has already heard (the other person hung up
        // before this reply landed) is over: nothing joins it, hangs it up or hands it to a new ring.
        if (r.ok && r.status === 'answered' && endedCall(id)) return;
        if (r.ok && r.status === 'answered' && outRef.current?.callId === id) {
          await joinLateAnswer();
        } else if (r.ok && r.status === 'answered' && directRef.current !== id) {
          // Review round 3 (Opus 6): Close pressed on No answer before this reply: nobody here will join, so the call is
          // ended rather than leave the other person connecting alone, unless a new ring in this chat takes it.
          await endUnlessRingTakes();
        } else if (r.ok && r.status === 'answered' && rejoined.current === id) {
          // Review round 5l (Codex 4): a new ring in this chat got this answered call first and joined it as another
          // device's. It is my own ring's answer, so a failed join hangs it up rather than leave the other person alone.
          rejoined.current = null;
          noteOwnCall(id); // P1918 D5: and its connected sound plays here
        }
      });
    }, Math.max(0, outDeadline + 250));
    return () => clearTimeout(t);
    // outDeadline is recomputed each render from the same row; key on the call and phase only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outCall?.call.id, outCall?.clockOffsetMs, outPhase, merge, releaseHeld, connectTo, takeMedia, ending, endedCall]);

  // Declined shows for 3 seconds, then the screen closes (D22).
  useEffect(() => {
    if (outPhase !== 'declined') return;
    const t = setTimeout(() => setOutgoing((o) => (o?.phase === 'declined' ? null : o)), DECLINED_SHOW_MS);
    return () => clearTimeout(t);
  }, [outPhase, setOutgoing]);
}
