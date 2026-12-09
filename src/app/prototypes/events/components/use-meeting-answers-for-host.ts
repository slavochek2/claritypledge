/**
 * @file use-meeting-answers-for-host.ts
 * @description P1819: the host's read of every registrant's meeting answers, by profile id, and the one plain-text line the
 * host's participant row shows. One read on open and when the participant list changes (answers are not editable after
 * the seat, so no timer). Mirrors use-hike-answers-for-host.ts.
 */
import { useEffect, useState } from 'react';
import { getMeetingAnswersForHost, type MeetingAnswerRow } from '@/app/data/meeting-registration';
import { hostingFrequencyLabel, meetingKindLabel } from '@/app/data/meeting-question-model';

export function useMeetingAnswersForHost(
  eventId: string | undefined,
  enabled: boolean,
  refreshKey?: unknown,
): ReadonlyMap<string, MeetingAnswerRow> {
  const [rows, setRows] = useState<ReadonlyMap<string, MeetingAnswerRow>>(new Map());
  useEffect(() => {
    if (!eventId || !enabled) { setRows(new Map()); return; }
    let cancelled = false;
    void getMeetingAnswersForHost(eventId).then((r) => {
      if (!cancelled) setRows(new Map(r.map((x) => [x.profileId, x])));
    });
    return () => { cancelled = true; };
  }, [eventId, enabled, refreshKey]);
  return rows;
}

/** "Hosts weekly · Hiring decision, Post-mortem" (the LinkedIn link is rendered beside it, not in the text). */
export function meetingHostLine(a: MeetingAnswerRow): string {
  return `Hosts ${hostingFrequencyLabel(a.frequency).toLowerCase()} · ${a.kinds.map(meetingKindLabel).join(', ')}`;
}
