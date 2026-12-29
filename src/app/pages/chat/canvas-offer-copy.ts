/**
 * @file canvas-offer-copy.ts
 * @description P1536 S5 (J7 to J10): the words of an offer row, in one place. The spec quotes "Make it about this", "Start a canvas" (J8's row labels), "Agencies canvas started · Open"
 * (J7) and "Send the material again to start this canvas." (D16); the rest is built as written here.
 * [FOUNDER DECISION F1: the row labels. Defaults, built as written: J8's row is `<Group>  [Make it about this] [Start a canvas]  ×`, one wording for every group, so no article
 * ("a" or "an") is ever chosen for a model-written name.]
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { DRAFT_ERROR_TEXT, SEND_SLOT_ELSEWHERE, SEND_SLOT_UPDATING, STALE_VIEW_TEXT } from './canvas-thread-copy';

export let OFFER_MAKE_LABEL = follow(() => t`Make it about this`, (words) => { OFFER_MAKE_LABEL = words; });
export let OFFER_START_LABEL = follow(() => t`Start a canvas`, (words) => { OFFER_START_LABEL = words; });
export let OFFER_OPEN_LABEL = follow(() => t`Open`, (words) => { OFFER_OPEN_LABEL = words; });
export const OFFER_UPDATING_LABEL = SEND_SLOT_UPDATING;
export const OFFER_ELSEWHERE_LABEL = SEND_SLOT_ELSEWHERE;
export let OFFER_SWITCHING_LABEL = follow(() => t`Switching…`, (words) => { OFFER_SWITCHING_LABEL = words; });
export let OFFER_STARTING_LABEL = follow(() => t`Starting…`, (words) => { OFFER_STARTING_LABEL = words; });
/** D16: after the kept material expired, each open offer's buttons are replaced by this. */
export let OFFER_EXPIRED_LINE = follow(() => t`Send the material again to start this canvas.`, (words) => { OFFER_EXPIRED_LINE = words; });
export let OFFER_LOAD_FAILED_TEXT = follow(() => t`The other canvases did not load.`, (words) => { OFFER_LOAD_FAILED_TEXT = words; });
export let OFFER_RETRY_LABEL = follow(() => t`Try again`, (words) => { OFFER_RETRY_LABEL = words; });
/** Two tabs, or a read that is behind: this tap named an offer or a revision that is not the draft's any more. */
export const OFFER_STALE_TEXT = STALE_VIEW_TEXT;
export let OFFER_UNAVAILABLE_TEXT = follow(() => t`That canvas can no longer be started from here.`, (words) => { OFFER_UNAVAILABLE_TEXT = words; });

export const offerStartedLine = (group: string): string => t`${group} canvas started`;
export const offerDismissLabel = (group: string): string => t`Dismiss ${group}`;

/** The sentence for a refusal of switch, start or dismiss; null when the screen only needs to re-read (the row says what changed). */
export function offerRefusedText(code: string): string | null {
  if (code === 'busy' || code === 'busy_elsewhere') return DRAFT_ERROR_TEXT.BUSY ?? null;
  if (code === 'cap_reached') return DRAFT_ERROR_TEXT.REVISION_CAP ?? null;
  if (code === 'stale_view') return OFFER_STALE_TEXT;
  if (code === 'not_offered') return OFFER_UNAVAILABLE_TEXT;
  return null; // expired: the row now reads "Send the material again…"
}
