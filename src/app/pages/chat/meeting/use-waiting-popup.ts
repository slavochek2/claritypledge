/**
 * @file use-waiting-popup.ts
 * @description P1825 §3: the host's "{name} wants to join this call" popup. One at a time, a newer one replaces it. It shows
 * only where the host can see it: the full call screen (this hook lives there), the tab in front, and the People panel closed.
 * `takeUnannounced` is called only then (or while People is open, where the host already sees the list), so a knock read
 * while the host was away still gets its one popup on return. A chime plays once per popup, never in a hidden tab.
 *
 * It closes on View, on a successful Admit, on `gone` (the store re-reads) and after 8 s. A refusal or a failed request
 * stops that timer and keeps the popup with the line until it is dismissed.
 */
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { playKnockTone } from '@/lib/calls/call-sounds';
import type { WaitingPerson } from '@/app/data/meeting-service';
import { requestPeopleOpen } from '@/app/components/calls/call-people-intent';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { ChatContext } from '../chat-state';
import { usePageVisible } from '../chat-hooks';
import { AFTER_REST_MS, NOTICE_MS, noticeMs } from '@/app/components/calls/room/call-notices';
import { useRestingOn } from '@/app/components/calls/room/use-resting-on';
import { MEETING_COPY, cantJoinText, inChatCallFullText, wantsToJoinText } from './meeting-copy';
import { callIsFull, takeUnannounced } from './meeting-waiting-store';
import { useHostWaiting } from './use-host-waiting';

/** As every notice at the top of the call (P1857 D113). */
export const POPUP_MS = NOTICE_MS;

export interface WaitingPopup {
  people: WaitingPerson[];
  /** When it closes by itself (Date.now() ms); kept when people who left are taken out, so pruning never restarts it. */
  until: number;
  /** A refusal or failure; while set, the popup stays until dismissed. */
  line: string | null;
}

export function useWaitingPopup(meeting: string | null, peopleOpen: boolean) {
  const waiting = useHostWaiting();
  const visible = usePageVisible();
  const refreshChats = useContext(ChatContext)?.refresh;
  const hosting = meeting !== null && waiting.conversationId === meeting;
  const [popup, setPopup] = useState<WaitingPopup | null>(null);
  /** An Admit is waiting for its answer: the 8 s timer waits too, so a refusal that comes late is still shown. */
  const [asking, setAsking] = useState<string | null>(null);

  useEffect(() => {
    if (!hosting || !meeting || !visible) return; // People open in a hidden tab is not seen either (/finish round 4, Codex)
    if (peopleOpen) {
      takeUnannounced(meeting); // the list is in front of the host: these people never pop up later
      return;
    }
    const fresh = takeUnannounced(meeting);
    if (fresh.length === 0) return;
    setPopup({ people: fresh, line: null, until: Date.now() + noticeMs(wantsToJoinText(fresh)) });
    if (document.visibilityState === 'hidden') return;
    try {
      playKnockTone();
    } catch {
      /* a refused chime is ignored; the popup still shows */
    }
  }, [hosting, meeting, peopleOpen, visible, waiting.people]);

  // Opening People closes it: the host sees the list there.
  useEffect(() => {
    if (peopleOpen) setPopup(null);
  }, [peopleOpen]);

  useEffect(() => {
    if (!hosting) setPopup(null);
  }, [hosting]);

  // Whether an Admit for this popup's person is out: a boolean, so another person's Admit settling never restarts the timer.
  const holding = !!popup && asking === popup.people[0]?.profileId;
  // P1857 D113: as every notice there, its time stands still while the pointer rests on it or the tab is hidden, and it stays
  // a moment after.
  const up = popup !== null;
  const { resting, rest } = useRestingOn(up);
  const still = resting || !visible;
  useEffect(() => {
    if (!up || !still) return;
    const from = Date.now();
    return () => setPopup((p) => p && { ...p, until: Math.max(p.until + Date.now() - from, Date.now() + AFTER_REST_MS) });
  }, [up, still]);
  useEffect(() => {
    if (!popup || popup.line || holding || still) return;
    const t = window.setTimeout(() => setPopup((p) => (p?.until === popup.until ? null : p)), Math.max(0, popup.until - Date.now()));
    return () => window.clearTimeout(t);
  }, [popup, holding, still]);

  const close = useCallback(() => setPopup(null), []);
  const view = useCallback(() => {
    setPopup(null);
    requestPeopleOpen();
  }, []);
  const { admit } = waiting;
  const call = useRef<CallContextValue | null>(null);
  call.current = useRoomCall();
  const admitFirst = useCallback(async () => {
    const person = popup?.people[0];
    if (!person) return;
    setAsking(person.profileId);
    const result = await admit(person, () => void refreshChats?.());
    // A slow answer belongs to the person it was asked for: a newer popup for someone else is left alone.
    const forThem = (p: WaitingPopup | null) => p?.people[0]?.profileId === person.profileId;
    const withLine = (line: string) => setPopup((p) => (p && forThem(p) ? { ...p, line } : p));
    if (result === 'ok' && callIsFull(call.current, meeting)) withLine(inChatCallFullText(person.name));
    else if (result === 'ok' || result === 'gone') setPopup((p) => (forThem(p) ? null : p));
    else if (result === 'blocked') withLine(cantJoinText(person.name));
    else if (result === 'failed' || result === 'full') withLine(MEETING_COPY.letInFailed);
    setAsking((a) => (a === person.profileId ? null : a)); // same batch as the line above, so the popup is never seen without it
  }, [popup, admit, refreshChats, meeting]);

  const stillWaiting = !!popup && popup.people.some((p) => waiting.people.some((w) => w.profileId === p.profileId));

  // People who left the list (cancelled, let in or denied elsewhere) leave the popup; when nobody is left it goes, unless it
  // carries a refusal line, which stays until dismissed. The update names the popup it saw, so a newer popup set in the same
  // commit (someone knocked in the same read) is never closed by it (/finish round 4, Codex and Gemini).
  useEffect(() => {
    if (!popup || popup.line || holding) return;
    const left = popup.people.filter((p) => waiting.people.some((w) => w.profileId === p.profileId));
    if (left.length === popup.people.length) return;
    setPopup((p) => (p !== popup ? p : left.length === 0 ? null : { ...p, people: left }));
  }, [popup, holding, waiting.people]);
  const first = popup?.people[0];
  const busy = !!first && (waiting.allBusy || waiting.busy.has(first.profileId));
  return { popup, shown: up, close, view, admitFirst, stillWaiting, busy, rest };
}

/** Who waits to join, for the host: one per call screen, because it chimes. `peopleOpen`: the People panel is open (P1825:
 *  then no popup and no chime; the host sees the list there). */
export function useMeetingKnock(conversationId: string | null, chat: { kind: string } | null | undefined, active: boolean, peopleOpen: boolean) {
  return useWaitingPopup(active && chat?.kind === 'circle' ? conversationId : null, peopleOpen);
}
