/** P1945: the words of the "needs a connection" body. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

/** [FOUNDER DECISION 2026-09-30] one title and line for every page with nothing stored. */
export let NEEDS_CONNECTION_DEFAULT_TITLE = follow(() => t`You're offline`, (words) => { NEEDS_CONNECTION_DEFAULT_TITLE = words; });
/** P1848: the server answers, this page's data does not. The page loader's own words (clarity-loader.tsx). */
export let NEEDS_CONNECTION_SLOW_TITLE = follow(() => t`This is taking longer than usual.`, (words) => { NEEDS_CONNECTION_SLOW_TITLE = words; });
export let NEEDS_CONNECTION_LINE = follow(() => t`This page hasn't been saved yet.`, (words) => { NEEDS_CONNECTION_LINE = words; });
