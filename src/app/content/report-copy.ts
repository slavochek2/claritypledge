/**
 * @file report-copy.ts
 * @description P1763: every user-visible string of the Report flow, in one place.
 * DRAFT: founder to approve. Wording is short and plain; nothing here is final.
 */

import type { ReportKind } from '@/app/data/reports';

/** DRAFT: founder to approve. The menu item. */
export const REPORT_MENU_LABEL = 'Report';

/** DRAFT: founder to approve. Dialog titles, by what is being reported. */
export const REPORT_TITLE: Record<ReportKind, string> = {
  profile: 'Report this person',
  story: 'Report this story',
  point: 'Report this point',
  chat_message: 'Report this message',
  letter: 'Report this letter',
};

/** DRAFT: founder to approve. Under the title. */
export const REPORT_INTRO = 'Tell us what is wrong. We read every report. The person is not told it was you.';

/** DRAFT: founder to approve. The reason list; `value` is what is sent. */
export const REPORT_REASONS = [
  { value: 'spam', label: 'Spam or scam' },
  { value: 'harassment', label: 'Harassment or bullying' },
  { value: 'hate', label: 'Hate or threats' },
  { value: 'sexual', label: 'Sexual or violent content' },
  { value: 'illegal', label: 'Something illegal' },
  { value: 'other', label: 'Something else' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['value'];

/** DRAFT: founder to approve. */
export const REPORT_REASON_LEGEND = 'Why are you reporting this?';
/** Shown under the form while Send is disabled. */
export const REPORT_REASON_HINT = 'Choose a reason to send the report.';
/** DRAFT: founder to approve. */
export const REPORT_NOTE_LABEL = 'Anything we should know? (optional)';
/** The note limit (the spec: at most 1,000 characters). */
export const REPORT_NOTE_MAX = 1000;
/** DRAFT: founder to approve. */
export const REPORT_SEND = 'Send report';
/** DRAFT: founder to approve. While the request is out. */
export const REPORT_SENDING = 'Sending...';
/** DRAFT: founder to approve. */
export const REPORT_CANCEL = 'Cancel';
/** DRAFT: founder to approve. */
export const REPORT_CLOSE = 'Close';

/** DRAFT: founder to approve. Confirmation. */
export const REPORT_SENT_TITLE = 'Report sent';
/** DRAFT: founder to approve. */
export const REPORT_SENT_BODY = 'Thank you. We will review it and tell you what we decided.';
/** DRAFT: founder to approve. */
export const REPORT_REFERENCE_LABEL = 'Your reference number';

/** DRAFT: founder to approve. The same words for a missing item and one the viewer cannot see. */
export const REPORT_ERROR_NOT_AVAILABLE = 'This is no longer available to report.';
/** DRAFT: founder to approve. */
export const REPORT_ERROR_DAILY_LIMIT = 'You have sent the most reports allowed for today. Try again tomorrow.';
/** DRAFT: founder to approve. */
export const REPORT_ERROR_GENERIC = 'Could not send the report. Please try again.';

/** DRAFT: founder to approve. Offered after a report about a person. */
export const REPORT_BLOCK_OFFER = 'You can also block this person. They will not be able to message you.';
/** DRAFT: founder to approve. */
export const REPORT_BLOCK_BUTTON = 'Block this person';
/** DRAFT: founder to approve. */
export const REPORT_BLOCKED = 'Blocked.';
/** DRAFT: founder to approve. */
export const REPORT_BLOCK_ERROR = 'Could not block. Please try again.';

// ---- "Your reports" in Settings and the founder's review page ----

/** DRAFT: founder to approve. Settings section. */
export const MY_REPORTS_TITLE = 'Your reports';
/** DRAFT: founder to approve. */
export const MY_REPORTS_OPEN = 'Show my reports';
/** DRAFT: founder to approve. */
export const MY_REPORTS_HIDE = 'Hide my reports';
/** DRAFT: founder to approve. */
export const MY_REPORTS_LOADING = 'Loading...';
/** DRAFT: founder to approve. */
export const MY_REPORTS_EMPTY = 'You have not sent any reports.';
/** DRAFT: founder to approve. */
export const MY_REPORTS_ERROR = 'Could not load your reports. Please try again.';
/** DRAFT: founder to approve. */
export const MY_REPORTS_RETRY = 'Try again';
/** DRAFT: founder to approve. Label for the dot on a decision not seen before. */
export const MY_REPORTS_NEW = 'New decision';
/** DRAFT: founder to approve. */
export const REPORT_REFERENCE_PREFIX = 'Reference';

/** DRAFT: founder to approve. What the reporter reads for each status. */
export const REPORT_STATUS_LABEL: Record<string, string> = {
  open: 'Waiting for review',
  no_action: 'Reviewed: no action needed',
  restricted: 'Reviewed: limited',
  removed: 'Reviewed: removed',
  already_gone: 'It was already gone',
};

/** DRAFT: founder to approve. Reason labels also come from REPORT_REASONS. */
export const REPORT_REASON_UNKNOWN = 'Other';

/** DRAFT: founder to approve. Founder page. */
export const ADMIN_REPORTS_TITLE = 'Reports';
/** DRAFT: founder to approve. */
export const ADMIN_REPORTS_HAND_NOTE =
  'Remove and Restrict take effect when you press them. Undo reverses them, unless another report still asks for the same.';
/** DRAFT: founder to approve. */
export const ADMIN_REPORTS_EMPTY = 'No reports.';
/** DRAFT: founder to approve. */
export const ADMIN_REPORTS_NO_NOTE = 'No note.';
/** DRAFT: founder to approve. */
export const ADMIN_REPORTS_NO_COPY = 'No copy was saved.';
/** DRAFT: founder to approve. */
export const ADMIN_REPORTS_CUT = '(cut: the copy was longer than the limit)';
/** DRAFT: founder to approve. */
export const ADMIN_REPORTS_OPEN_ITEM = 'Open the item';
/** DRAFT: founder to approve. */
export const ADMIN_REPORTS_DECIDE_ERROR = 'Could not confirm that decision. Check the report before trying again.';
/** DRAFT: founder to approve. */
export const ADMIN_REPORTS_UNDO = 'Undo (reopen)';
/** DRAFT: founder to approve. Button labels for the three outcomes. */
export const ADMIN_DECISION_LABEL = {
  no_action: 'No action',
  restricted: 'Restrict',
  removed: 'Remove',
} as const;
/** DRAFT: founder to approve. */
export const ADMIN_KIND_LABEL: Record<string, string> = {
  profile: 'Person',
  story: 'Story',
  point: 'Point',
  chat_message: 'Chat message',
  letter: 'Letter',
};
/** DRAFT: founder to approve. Shown above what is removed or restricted now. */
export const ADMIN_IN_FORCE_TITLE = 'Removed or restricted now';
/** DRAFT: founder to approve. */
export const ADMIN_IN_FORCE_RESTRICTED = 'Restricted person';
/** DRAFT: founder to approve. */
export const ADMIN_IN_FORCE_UNDO = 'Undo';
/** DRAFT: founder to approve. */
export const ADMIN_IN_FORCE_ERROR = 'Could not confirm the undo. If its report is listed above, undo it there.';
/** DRAFT: founder to approve. */
export const ADMIN_IN_FORCE_LOAD_ERROR = 'Could not load this list.';
/** DRAFT: founder to approve. */
export const ADMIN_IN_FORCE_RETRY = 'Try again';
/** DRAFT: founder to approve. "N of 7 days left". */
export function adminDaysLeft(left: number): string {
  return `${left} of 7 days left`;
}
