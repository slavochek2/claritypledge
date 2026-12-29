/**
 * @file use-registration-step.ts
 * @description P1529 D16, D24: the event page's registration step for a flow that asks before the seat, and the one place
 * that turns a registration's outcome into what the page shows. Other flows only use the outcome half.
 *
 * One `submit` serves every case: signed out it keeps the answers in this browser and goes to sign-up (nothing is sent);
 * signed in it registers, or joins the waiting list when the event is full. A place that went in the meantime is
 * "This event just filled up." with the answers kept, and the waiting list offered.
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { toast } from 'sonner';
import { registerForEvent } from '@/app/data/event-registration';
import { hikeWaitAnswers, joinWaitingList, joinWaitlist, type WaitlistResult } from '@/app/data/event-waitlist';
import { registerForHike } from '@/app/data/hike-registration';
import { DEFAULT_HIKE_ASKS, type HikeAnswers, type HikeAsks, type HikeWhen } from '@/app/data/hike-answer-model';
import { HIKE_NOW_ONLY_NOTICE } from './hike-copy';
import { clearRegistrationDraft, saveHikeDraft, saveRegistrationDraft } from '@/app/data/registration-draft';
import type { PrepChoice, RegistrationAnswers } from '@/app/data/registration-answer-model';
import { isSessionMismatch } from '@/lib/session-guard';
import { trackRsvpCompleted } from '../rsvp-analytics';
import { useWaitlistState } from './use-waitlist-state';

export type RsvpRefusal = 'full' | 'cancelled' | null;

export function refusalMessage(refusal: 'full' | 'cancelled'): string {
  return refusal === 'full' ? t`This event is full.` : t`This event has been cancelled.`;
}

/** P1927: a join answered 'past' (the event started more than the grace period ago). */
export let PAST_JOIN_MESSAGE = follow(() => t`This event is over.`, (words) => { PAST_JOIN_MESSAGE = words; });
/** P1927: a join that could not be sent or was refused for a reason the page has no state for. */
export let JOIN_FAILED_MESSAGE = follow(() => t`Couldn't join the waiting list. Please try again.`, (words) => { JOIN_FAILED_MESSAGE = words; });

/**
 * P1927: what the page does with a join's answer, shared by every flow. 'listed': on the list. 'register': a place is free
 * (or the person already has one), so register instead. 'done': the page now shows why (closed, cancelled, past).
 * 'retry': failed, keep the form. A meeting answer the server refused is handled by the meeting step before this.
 */
export function joinOutcome(r: WaitlistResult, page: { onClosed?: () => void; onRefused: (r: 'cancelled') => void }): 'listed' | 'register' | 'done' | 'retry' {
  if (r === 'ok' || r === 'already') return 'listed';
  if (r === 'not_full' || r === 'registered') return 'register';
  if (r === 'closed') { page.onClosed?.(); return 'done'; }
  if (r === 'cancelled') { page.onRefused('cancelled'); return 'done'; }
  if (r === 'past') { toast.error(PAST_JOIN_MESSAGE); return 'done'; }
  toast.error(JOIN_FAILED_MESSAGE);
  return 'retry';
}

export function useRegistrationStep(opts: {
  event: { id: string; slug: string; seriesSlug?: string | null } | null | undefined;
  userId: string | undefined;
  /** `now`: the mastermind's person chose to prepare now (R20). P1855: the page lands on the confirmation either way. */
  onRegistered: (now?: boolean) => void;
  onRefused: (refusal: 'full' | 'cancelled') => void;
  onSessionLost: () => void;
  /** P1700: the server refused with the removal messages; the page re-reads the removal status and shows its notice. */
  onClosed?: () => void;
  /** The event is full for this person: the same form joins the waiting list. */
  full?: boolean;
  /** A flow that asks, for someone without a place: read whether they are on the waiting list. Absent in every other flow. */
  readsWaitlist?: boolean;
  /** Signed out: the answers are kept and the person goes to the normal sign-up. */
  onSignIn?: () => void;
  /** P1675: a hike has a seat (new or already held); `when` is the person's answer. P1855: every answer lands on the confirmation. */
  onHikeRegistered?: (when: HikeWhen) => void;
  /** P1675 R6: which optional hike questions the event asks (both when absent). */
  hikeAsks?: HikeAsks;
}) {
  const hikeAsks = opts.hikeAsks ?? DEFAULT_HIKE_ASKS;
  const [asking, setAsking] = useState(false);
  const [hikePrefill, setHikePrefill] = useState<HikeAnswers | null>(null);
  const [nowOnly, setNowOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filled, setFilled] = useState(false);
  const [prefill, setPrefill] = useState<RegistrationAnswers | null>(null);
  const [prefillPrep, setPrefillPrep] = useState<PrepChoice | null>(null);
  const waitlist = useWaitlistState(opts.event, opts.userId, !!opts.readsWaitlist);
  const slug = opts.event?.slug;

  /** True when the answers went somewhere (a place, the list, sign-up) or the page now says why not; false when a retry is needed. */
  const submit = async (answers: RegistrationAnswers, extra?: { prep?: PrepChoice }): Promise<boolean> => {
    if (!opts.event || !slug) return false;
    if (!opts.userId) {
      // Signed out. Kept only if the browser lets us; without it the form simply opens empty on the way back.
      saveRegistrationDraft(slug, opts.full ? 'waitlist' : 'register', answers, Date.now(), extra?.prep);
      setAsking(false);
      opts.onSignIn?.();
      return true;
    }
    setBusy(true);
    try {
      if (opts.full) {
        const next = joinOutcome(await joinWaitlist(slug, opts.userId, answers), opts);
        if (next === 'listed') {
          waitlist.setOnList(true);
          // P1927: the answers just sent fill "Change my answers" in this visit (the entry read is from page load).
          setPrefill(answers);
          setPrefillPrep(extra?.prep ?? null);
          clearRegistrationDraft(slug);
          setAsking(false);
          return true;
        }
        if (next === 'done') { setAsking(false); return true; }
        if (next === 'retry') return false;
        // 'register': a place is free after all (or they already have one), so register below
      }
      const result = await registerForEvent(opts.event, opts.userId, answers);
      if (result === 'ok') trackRsvpCompleted(opts.event, 'signed_in'); // P1969: a new place only
      if (result === 'ok' || result === 'already') {
        clearRegistrationDraft(slug);
        setAsking(false);
        opts.onRegistered(extra?.prep === 'now');
        return true;
      } else if (result === 'full') {
        // The answers stay (the form keeps them; a saved draft stays too). The page offers the waiting list.
        // The submitted prep choice is kept with them (as keepAnswers does), so the waiting-list form redraws with a "now" intact.
        setPrefill(answers);
        setPrefillPrep(extra?.prep ?? null);
        setFilled(true);
        setAsking(false);
        opts.onRefused('full');
        return true;
      } else if (result === 'closed') {
        setAsking(false);
        opts.onClosed?.();
        return true;
      } else if (result === 'cancelled') {
        setAsking(false);
        opts.onRefused('cancelled');
        return true;
      }
      toast.error(t`Couldn't register you. Please try again.`);
      return false;
    } catch (err) {
      // A lost session signs in again; anything else keeps the step open with the answers and says to try again.
      if (isSessionMismatch(err)) { opts.onSessionLost(); return true; }
      toast.error(t`Couldn't register you. Please try again.`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** P1675: the hike's form. Same contract as `submit`: true when the answers went somewhere or the page says why not. */
  const submitHike = async (answers: HikeAnswers): Promise<boolean> => {
    if (!opts.event || !slug) return false;
    if (!opts.userId) {
      saveHikeDraft(slug, answers, hikeAsks);
      setAsking(false);
      opts.onSignIn?.();
      return true;
    }
    setBusy(true);
    try {
      if (opts.full) {
        // P1927: full: the same form joins the waiting list with these answers, checked as a registration would.
        const listed = await joinWaitingList(slug, opts.userId, hikeWaitAnswers(answers, hikeAsks));
        if (listed === 'now_only') {
          setHikePrefill(answers);
          setNowOnly(true);
          setAsking(true);
          toast(HIKE_NOW_ONLY_NOTICE);
          return true;
        }
        const next = joinOutcome(listed, opts);
        if (next === 'listed') { waitlist.setOnList(true); waitlist.keepHike(answers); clearRegistrationDraft(slug); setAsking(false); return true; }
        if (next === 'done') { setAsking(false); return true; }
        if (next === 'retry') return false;
        // 'register': a place is free after all
      }
      const result = await registerForHike(opts.event, opts.userId, answers, hikeAsks);
      if (result === 'ok') trackRsvpCompleted(opts.event, 'signed_in'); // P1969: a new place only
      if (result === 'ok' || result === 'already') {
        clearRegistrationDraft(slug);
        setAsking(false);
        opts.onHikeRegistered?.(answers.when);
        return true;
      }
      if (result === 'now_only') {
        // The form opened before the cutoff and was sent after it: it reopens with only "now", every other answer kept.
        // "later" is kept so the form clears it (later is no longer offered): the person picks "now" themselves.
        setHikePrefill(answers);
        setNowOnly(true);
        setAsking(true);
        toast(HIKE_NOW_ONLY_NOTICE);
        return true;
      }
      if (result === 'full' || result === 'cancelled') {
        if (result === 'full') { setHikePrefill(answers); setFilled(true); } // P1927: the answers stay for the waiting list
        setAsking(false);
        opts.onRefused(result);
        return true;
      }
      toast.error(result === 'not_found' ? t`Couldn't find this hike.` : t`Couldn't register you. Please try again.`);
      return false;
    } catch (err) {
      if (isSessionMismatch(err)) { opts.onSessionLost(); return true; }
      toast.error(t`Couldn't register you. Please try again.`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  return {
    submitHike,
    hikePrefill,
    nowOnly,
    keepHikeAnswers: (saved: HikeAnswers) => setHikePrefill(saved),
    askHike: (saved?: HikeAnswers | null) => { const s = saved ?? hikePrefill ?? waitlist.hikeEntry; if (s) setHikePrefill(s); setAsking(true); },
    asking, busy, submit,
    /** Answers saved before sign-up, filling the form. */
    prefill: prefill ?? waitlist.entry,
    /** "This event just filled up." is showing: a place went while the person was registering or signing in. */
    filled,
    markFilled: () => setFilled(true),
    keepAnswers: (saved: RegistrationAnswers, prep?: PrepChoice | null) => { setPrefill(saved); setPrefillPrep(prep ?? null); },
    ask: (saved?: RegistrationAnswers | null, prep?: PrepChoice | null) => { if (saved) { setPrefill(saved); setPrefillPrep(prep ?? null); } setAsking(true); },
    /** R20: the UI choice kept with the answers (null when none). */
    prefillPrep,
    cancel: () => setAsking(false),
    onWaitlist: waitlist.onList,
    leaveWaitlist: waitlist.leave,
    leaving: waitlist.leaving,
    /** P1927: the list state for the flows outside this step (one tap, the meeting step). */
    setOnWaitlist: waitlist.setOnList,
    meetingEntry: waitlist.meetingEntry,
    keepMeetingEntry: waitlist.keepMeeting,
  };
}
