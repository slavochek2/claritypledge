/**
 * @file use-waitlist-state.ts
 * @description P1529 D24, P1927: whether the signed-in person is on this event's waiting list, and the quiet "Leave the
 * waiting list". Read only on a limited event, for someone without a place (one read of their own row). Joining sets it from
 * the registration step; a registration (their own, the host's Add, or an automatic promotion) removes the entry on the server.
 * The entry's answers fill the form when the person changes them.
 */
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getMyWaitlistEntry, leaveWaitlist, type MyWaitlistEntry } from '@/app/data/event-waitlist';
import type { HikeAnswers } from '@/app/data/hike-answer-model';
import type { MeetingAnswers } from '@/app/data/meeting-question-model';

export function useWaitlistState(event: { id: string; slug: string } | null | undefined, userId: string | undefined, enabled: boolean) {
  const [onList, setOnList] = useState(false);
  const [full, setFull] = useState<MyWaitlistEntry | null>(null);
  const [leaving, setLeaving] = useState(false);
  const eventId = event?.id;
  const slug = event?.slug;

  useEffect(() => {
    if (!enabled || !eventId || !userId) { setOnList(false); setFull(null); return; }
    let cancelled = false;
    getMyWaitlistEntry(eventId, userId)
      .then(e => { if (!cancelled) { setOnList(!!e); setFull(e); } })
      .catch(() => { /* the button then offers the list again, which answers "already" */ });
    return () => { cancelled = true; };
  }, [enabled, eventId, userId]);

  const leave = useCallback(async () => {
    if (!slug) return;
    setLeaving(true);
    try {
      await leaveWaitlist(slug);
      setOnList(false);
      setFull(null);
    } catch {
      toast.error(t`Couldn't take you off the waiting list. Please try again.`);
    } finally {
      setLeaving(false);
    }
  }, [slug]);

  /** `entry` is the mastermind's answers (its form's prefill); `meetingEntry` and `hikeEntry` the other flows'. */
  // P1927: a join just sent keeps its answers here, so "Change my answers" reopens the form with them without a read.
  const keepMeeting = useCallback((a: MeetingAnswers) => setFull(f => ({ mastermind: f?.mastermind ?? null, hike: f?.hike ?? null, meeting: a })), []);
  const keepHike = useCallback((a: HikeAnswers) => setFull(f => ({ mastermind: f?.mastermind ?? null, meeting: f?.meeting ?? null, hike: a })), []);

  return { onList, setOnList, keepMeeting, keepHike, entry: full?.mastermind ?? null, meetingEntry: full?.meeting ?? null, hikeEntry: full?.hike ?? null, leaving, leave };
}
