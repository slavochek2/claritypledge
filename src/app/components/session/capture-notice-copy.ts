/**
 * @file capture-notice-copy.ts
 * @description The transcription words every opening of the app loads: two notices and a thread title's ending. The rest is in
 * capture-copy.ts, which only comes with the screens that show it (P1587).
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

/** [FOUNDER DECISION: copy, proposed] Session rule 7: starting in another chat stops the recording here, and says so. */
export let STOPPED_ELSEWHERE_NOTICE = follow(() => t`Stopped transcribing in your other chat. You are now transcribing here.`, (words) => { STOPPED_ELSEWHERE_NOTICE = words; });

/** [FOUNDER DECISION: copy, proposed] Session rule 5: the room ended while this person was paused. */
export let ROOM_ENDED_NOTICE = follow(() => t`This transcription ended. Start again to begin a new session.`, (words) => { ROOM_ENDED_NOTICE = words; });

/** [FOUNDER DECISION: copy, proposed] Appended to a session thread's title when someone's audio did not all arrive (decision 4). */
export let INCOMPLETE_TITLE_SUFFIX = follow(() => t`some audio missing`, (words) => { INCOMPLETE_TITLE_SUFFIX = words; });
