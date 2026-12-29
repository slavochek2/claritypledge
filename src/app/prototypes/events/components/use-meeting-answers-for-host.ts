/**
 * @file use-meeting-answers-for-host.ts
 * @description P1819: the host's read of every registrant's meeting answers, by profile id, and the one plain-text line the
 * host's participant row shows. One read on open and when the participant list changes (answers are not editable after
 * the seat, so no timer). Mirrors use-hike-answers-for-host.ts.
 */
import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import { getMeetingAnswersForHost, type MeetingAnswerRow } from '@/app/data/meeting-registration';
import { formMeetingLabel, hostingFrequencyLabel, meetingKindLabel } from '@/app/data/meeting-question-model';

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

/**
 * "High-stakes meetings weekly · Hiring, Board prep" (the LinkedIn link is rendered beside it, not in the text).
 * An answer to P1819's earlier question says that it was about all meetings.
 */
export function meetingHostLine(a: MeetingAnswerRow): string {
  if (a.frequency === 'hs_never') return t`Never leads high-stakes meetings`;
  const often = hostingFrequencyLabel(a.frequency).toLowerCase();
  const highStakes = a.frequency.startsWith('hs_');
  const meetings = [...a.kinds.map(highStakes ? formMeetingLabel : meetingKindLabel), ...a.own].join(', ');
  return highStakes ? t`High-stakes meetings ${often} · ${meetings}` : t`All meetings ${often} (earlier form) · ${meetings}`;
}
