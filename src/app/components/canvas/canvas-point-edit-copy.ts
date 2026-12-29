/** P1945: the sentences of editing a point by hand, which follow the language. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

// [FOUNDER COPY: approved] every sentence below is shown to the owner; the founder agreed this wording in the P1614 review ("Your mirror agent").
export let EMPTY_POINT_TEXT = follow(() => t`A point needs some words.`, (words) => { EMPTY_POINT_TEXT = words; });
export let BUSY_POINT_TEXT = follow(() => t`Your mirror agent is updating this canvas. Save again when it finishes.`, (words) => { BUSY_POINT_TEXT = words; });
export let RUN_GOING_TEXT = follow(() => t`Your mirror agent is updating this canvas. Save is back when it finishes.`, (words) => { RUN_GOING_TEXT = words; });
export let STALE_POINT_TEXT = follow(() => t`This draft changed while you were editing. Save again to apply your text.`, (words) => { STALE_POINT_TEXT = words; });
export let FAILED_POINT_TEXT = follow(() => t`Could not save this point. Try again.`, (words) => { FAILED_POINT_TEXT = words; });
export let GONE_POINT_TEXT = follow(() => t`This point changed while you were typing. Your text is kept here to copy.`, (words) => { GONE_POINT_TEXT = words; });
