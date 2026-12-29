/**
 * @file report-copy.ts
 * @description P1763: every user-visible string of the Report flow, in one place.
 * DRAFT: founder to approve. Wording is short and plain; nothing here is final.
 */

import { copyOf, follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { ReportKind } from '@/app/data/reports';

/** DRAFT: founder to approve. The menu item. */
export let REPORT_MENU_LABEL = follow(() => t`Report`, (words) => { REPORT_MENU_LABEL = words; });

/** DRAFT: founder to approve. Dialog titles, by what is being reported. */
export const REPORT_TITLE: Record<ReportKind, string> = copyOf(() => ({
  profile: t`Report this person`,
  story: t`Report this story`,
  point: t`Report this point`,
  chat_message: t`Report this message`,
  letter: t`Report this letter`,
}));

/** DRAFT: founder to approve. Under the title. */
export let REPORT_INTRO = follow(() => t`Tell us what is wrong. We read every report. The person is not told it was you.`, (words) => { REPORT_INTRO = words; });

/** DRAFT: founder to approve. The reason list; `value` is what is sent. */
export const REPORT_REASONS = copyOf(() => ([
  { value: 'spam', label: t`Spam or scam` },
  { value: 'harassment', label: t`Harassment or bullying` },
  { value: 'hate', label: t`Hate or threats` },
  { value: 'sexual', label: t`Sexual or violent content` },
  { value: 'illegal', label: t`Something illegal` },
  { value: 'other', label: t`Something else` },
] as const));

export type ReportReason = (typeof REPORT_REASONS)[number]['value'];

/** DRAFT: founder to approve. */
export let REPORT_REASON_LEGEND = follow(() => t`Why are you reporting this?`, (words) => { REPORT_REASON_LEGEND = words; });
/** Shown under the form while Send is disabled. */
export let REPORT_REASON_HINT = follow(() => t`Choose a reason to send the report.`, (words) => { REPORT_REASON_HINT = words; });
/** DRAFT: founder to approve. */
export let REPORT_NOTE_LABEL = follow(() => t`Anything we should know? (optional)`, (words) => { REPORT_NOTE_LABEL = words; });
/** The note limit (the spec: at most 1,000 characters). */
export const REPORT_NOTE_MAX = 1000;
/** DRAFT: founder to approve. */
export let REPORT_SEND = follow(() => t`Send report`, (words) => { REPORT_SEND = words; });
/** DRAFT: founder to approve. While the request is out. */
export let REPORT_SENDING = follow(() => t`Sending...`, (words) => { REPORT_SENDING = words; });
/** DRAFT: founder to approve. */
export let REPORT_CANCEL = follow(() => t`Cancel`, (words) => { REPORT_CANCEL = words; });
/** DRAFT: founder to approve. */
export let REPORT_CLOSE = follow(() => t`Close`, (words) => { REPORT_CLOSE = words; });

/** DRAFT: founder to approve. Confirmation. */
export let REPORT_SENT_TITLE = follow(() => t`Report sent`, (words) => { REPORT_SENT_TITLE = words; });
/** DRAFT: founder to approve. */
export let REPORT_SENT_BODY = follow(() => t`Thank you. We will review it and tell you what we decided.`, (words) => { REPORT_SENT_BODY = words; });
/** DRAFT: founder to approve. */
export let REPORT_REFERENCE_LABEL = follow(() => t`Your reference number`, (words) => { REPORT_REFERENCE_LABEL = words; });

/** DRAFT: founder to approve. The same words for a missing item and one the viewer cannot see. */
export let REPORT_ERROR_NOT_AVAILABLE = follow(() => t`This is no longer available to report.`, (words) => { REPORT_ERROR_NOT_AVAILABLE = words; });
/** DRAFT: founder to approve. */
export let REPORT_ERROR_DAILY_LIMIT = follow(() => t`You have sent the most reports allowed for today. Try again tomorrow.`, (words) => { REPORT_ERROR_DAILY_LIMIT = words; });
/** DRAFT: founder to approve. */
export let REPORT_ERROR_GENERIC = follow(() => t`Could not send the report. Please try again.`, (words) => { REPORT_ERROR_GENERIC = words; });

/** DRAFT: founder to approve. Offered after a report about a person. */
export let REPORT_BLOCK_OFFER = follow(() => t`You can also block this person. They will not be able to message you.`, (words) => { REPORT_BLOCK_OFFER = words; });
/** DRAFT: founder to approve. */
export let REPORT_BLOCK_BUTTON = follow(() => t`Block this person`, (words) => { REPORT_BLOCK_BUTTON = words; });
/** DRAFT: founder to approve. */
export let REPORT_BLOCKED = follow(() => t`Blocked.`, (words) => { REPORT_BLOCKED = words; });
/** DRAFT: founder to approve. */
export let REPORT_BLOCK_ERROR = follow(() => t`Could not block. Please try again.`, (words) => { REPORT_BLOCK_ERROR = words; });

// ---- "Your reports" in Settings and the founder's review page ----

/** DRAFT: founder to approve. Settings section. */
export let MY_REPORTS_TITLE = follow(() => t`Your reports`, (words) => { MY_REPORTS_TITLE = words; });
/** DRAFT: founder to approve. */
export let MY_REPORTS_OPEN = follow(() => t`Show my reports`, (words) => { MY_REPORTS_OPEN = words; });
/** DRAFT: founder to approve. */
export let MY_REPORTS_HIDE = follow(() => t`Hide my reports`, (words) => { MY_REPORTS_HIDE = words; });
/** DRAFT: founder to approve. */
export let MY_REPORTS_LOADING = follow(() => t`Loading...`, (words) => { MY_REPORTS_LOADING = words; });
/** DRAFT: founder to approve. */
export let MY_REPORTS_EMPTY = follow(() => t`You have not sent any reports.`, (words) => { MY_REPORTS_EMPTY = words; });
/** DRAFT: founder to approve. */
export let MY_REPORTS_ERROR = follow(() => t`Could not load your reports. Please try again.`, (words) => { MY_REPORTS_ERROR = words; });
/** DRAFT: founder to approve. */
export let MY_REPORTS_RETRY = follow(() => t`Try again`, (words) => { MY_REPORTS_RETRY = words; });
/** DRAFT: founder to approve. Label for the dot on a decision not seen before. */
export let MY_REPORTS_NEW = follow(() => t`New decision`, (words) => { MY_REPORTS_NEW = words; });
/** DRAFT: founder to approve. */
export let REPORT_REFERENCE_PREFIX = follow(() => t`Reference`, (words) => { REPORT_REFERENCE_PREFIX = words; });

/** DRAFT: founder to approve. What the reporter reads for each status. */
export const REPORT_STATUS_LABEL: Record<string, string> = copyOf(() => ({
  open: t`Waiting for review`,
  no_action: t`Reviewed: no action needed`,
  restricted: t`Reviewed: limited`,
  removed: t`Reviewed: removed`,
  already_gone: t`It was already gone`,
}));

/** DRAFT: founder to approve. Reason labels also come from REPORT_REASONS. */
export let REPORT_REASON_UNKNOWN = follow(() => t`Other`, (words) => { REPORT_REASON_UNKNOWN = words; });

/** DRAFT: founder to approve. Founder page. */
export let ADMIN_REPORTS_TITLE = follow(() => t`Reports`, (words) => { ADMIN_REPORTS_TITLE = words; });
/** DRAFT: founder to approve. */
export let ADMIN_REPORTS_HAND_NOTE =
  follow(() => t`Remove and Restrict take effect when you press them. Undo reverses them, unless another report still asks for the same.`, (words) => { ADMIN_REPORTS_HAND_NOTE = words; });
/** DRAFT: founder to approve. */
export let ADMIN_REPORTS_EMPTY = follow(() => t`No reports.`, (words) => { ADMIN_REPORTS_EMPTY = words; });
/** DRAFT: founder to approve. */
export let ADMIN_REPORTS_NO_NOTE = follow(() => t`No note.`, (words) => { ADMIN_REPORTS_NO_NOTE = words; });
/** DRAFT: founder to approve. */
export let ADMIN_REPORTS_NO_COPY = follow(() => t`No copy was saved.`, (words) => { ADMIN_REPORTS_NO_COPY = words; });
/** DRAFT: founder to approve. */
export let ADMIN_REPORTS_CUT = follow(() => t`(cut: the copy was longer than the limit)`, (words) => { ADMIN_REPORTS_CUT = words; });
/** DRAFT: founder to approve. */
export let ADMIN_REPORTS_OPEN_ITEM = follow(() => t`Open the item`, (words) => { ADMIN_REPORTS_OPEN_ITEM = words; });
/** DRAFT: founder to approve. */
export let ADMIN_REPORTS_DECIDE_ERROR = follow(() => t`Could not confirm that decision. Check the report before trying again.`, (words) => { ADMIN_REPORTS_DECIDE_ERROR = words; });
/** DRAFT: founder to approve. */
export let ADMIN_REPORTS_UNDO = follow(() => t`Undo (reopen)`, (words) => { ADMIN_REPORTS_UNDO = words; });
/** DRAFT: founder to approve. Button labels for the three outcomes. */
export const ADMIN_DECISION_LABEL = copyOf(() => ({
  no_action: t`No action`,
  restricted: t`Restrict`,
  removed: t`Remove`,
} as const));
/** DRAFT: founder to approve. */
export const ADMIN_KIND_LABEL: Record<string, string> = copyOf(() => ({
  profile: t`Person`,
  story: t`Story`,
  point: t`Point`,
  chat_message: t`Chat message`,
  letter: t`Letter`,
}));
/** DRAFT: founder to approve. Shown above what is removed or restricted now. */
export let ADMIN_IN_FORCE_TITLE = follow(() => t`Removed or restricted now`, (words) => { ADMIN_IN_FORCE_TITLE = words; });
/** DRAFT: founder to approve. */
export let ADMIN_IN_FORCE_RESTRICTED = follow(() => t`Restricted person`, (words) => { ADMIN_IN_FORCE_RESTRICTED = words; });
/** DRAFT: founder to approve. */
export let ADMIN_IN_FORCE_UNDO = follow(() => t`Undo`, (words) => { ADMIN_IN_FORCE_UNDO = words; });
/** DRAFT: founder to approve. */
export let ADMIN_IN_FORCE_ERROR = follow(() => t`Could not confirm the undo. If its report is listed above, undo it there.`, (words) => { ADMIN_IN_FORCE_ERROR = words; });
/** DRAFT: founder to approve. */
export let ADMIN_IN_FORCE_LOAD_ERROR = follow(() => t`Could not load this list.`, (words) => { ADMIN_IN_FORCE_LOAD_ERROR = words; });
/** DRAFT: founder to approve. */
export let ADMIN_IN_FORCE_RETRY = follow(() => t`Try again`, (words) => { ADMIN_IN_FORCE_RETRY = words; });
/** DRAFT: founder to approve. "N of 7 days left". */
export function adminDaysLeft(left: number): string {
  return t`${left} of 7 days left`;
}
