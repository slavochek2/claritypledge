/**
 * @file use-meeting-registration.ts
 * @description P1819: the event page's registration step for an event asking the meeting questions. Same contract as the
 * hike's `submitHike` (use-registration-step.ts): signed out, the answers are kept in this browser and the person goes to
 * sign-up; signed in, the server registers them with the answers in one call. A refusal of one answer reopens the form with
 * that question marked. Whether LinkedIn is asked is read when the form opens (a boolean, never the URL).
 */
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { myProfileHasLinkedin, registerWithMeetingAnswers } from '@/app/data/meeting-registration';
import { saveMeetingDraft } from '@/app/data/meeting-draft';
import { clearRegistrationDraft } from '@/app/data/registration-draft';
import type { MeetingAnswers, MeetingQuestionKey } from '@/app/data/meeting-question-model';
import { isSessionMismatch } from '@/lib/session-guard';

export function useMeetingRegistration(opts: {
  event: { id: string; slug: string } | null | undefined;
  userId: string | undefined;
  onRegistered: () => void;
  onRefused: (refusal: 'full' | 'cancelled') => void;
  onClosed: () => void;
  onSessionLost: () => void;
  onSignIn: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // Signed out the profile is unknown, so the field is shown; the server ignores it when the profile already has one.
  const [asksLinkedin, setAsksLinkedin] = useState(true);
  const [prefill, setPrefill] = useState<MeetingAnswers | null>(null);
  const [serverInvalid, setServerInvalid] = useState<MeetingQuestionKey | null>(null);

  const opening = useRef(false);
  // P1819 review: the page is reused across events, so another event's form state never carries over.
  const eventId = opts.event?.id;
  const currentEvent = useRef(eventId);
  useEffect(() => {
    currentEvent.current = eventId;
    setAsking(false); setPrefill(null); setServerInvalid(null); setAsksLinkedin(true);
  }, [eventId]);
  const ask = async (saved?: MeetingAnswers | null) => {
    if (opening.current) return; // P1819 review: a double tap reads the profile once
    opening.current = true;
    try {
      if (saved) setPrefill(saved);
      setServerInvalid(null);
      const forEvent = currentEvent.current;
      if (opts.userId) setAsksLinkedin(!(await myProfileHasLinkedin()));
      else setAsksLinkedin(true);
      if (currentEvent.current !== forEvent) return; // the person moved to another event meanwhile
      setAsking(true);
    } finally { opening.current = false; }
  };

  /** True when the answers went somewhere (a place, sign-up) or the page now says why not; false when a retry is needed. */
  const submit = async (answers: MeetingAnswers): Promise<boolean> => {
    const event = opts.event;
    if (!event) return false;
    if (!opts.userId) {
      // P1819 review: a browser that refuses storage (private mode, full) loses the answers on sign-up; say so first.
      if (!saveMeetingDraft(event.slug, answers)) toast.error("This browser couldn't keep your answers. You'll answer again after signing in.");
      setAsking(false);
      opts.onSignIn();
      return true;
    }
    setBusy(true);
    setServerInvalid(null); // P1858: the same refusal twice in a row must mark the question again
    try {
      const result = await registerWithMeetingAnswers(event, opts.userId, answers);
      if (result === 'ok' || result === 'already') {
        clearRegistrationDraft(event.slug);
        setAsking(false);
        opts.onRegistered();
        return true;
      }
      if (typeof result === 'object') {
        // A LinkedIn refusal after sign-in means the profile had none after all: the field is shown.
        if (result.invalid === 'linkedin') setAsksLinkedin(true);
        setPrefill(answers);
        setServerInvalid(result.invalid);
        setAsking(true);
        return true;
      }
      if (result === 'full' || result === 'cancelled') { setAsking(false); opts.onRefused(result); return true; }
      if (result === 'closed') { setAsking(false); opts.onClosed(); return true; }
      toast.error(result === 'not_found' ? "Couldn't find this event." : "Couldn't register you. Please try again.");
      return false;
    } catch (err) {
      if (isSessionMismatch(err)) { opts.onSessionLost(); return true; }
      toast.error("Couldn't register you. Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  return { asking, busy, asksLinkedin, prefill, serverInvalid, ask, submit, keep: (a: MeetingAnswers) => setPrefill(a), cancel: () => setAsking(false) };
}
