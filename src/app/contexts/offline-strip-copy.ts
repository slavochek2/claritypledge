/** P1945: the offline strip's two fixed texts. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

/** Copy — UI Contract. [FOUNDER DECISION: copy — PROPOSED] */
export let STRIP_OFFLINE_TEXT = follow(() => t`Offline`, (words) => { STRIP_OFFLINE_TEXT = words; });
/** [FOUNDER DECISION 2026-09-30] "Offline · saved copy from {age}"; under a minute: "Offline · saved copy". */
/** A saved copy shown because the network is slow, not down (P1337): never called offline. */
export let STRIP_SLOW_TEXT = follow(() => t`Saved copy · updating…`, (words) => { STRIP_SLOW_TEXT = words; });
