/** P1945: the new-version toast. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

/** [FOUNDER DECISION 2026-10-05] copy approved verbatim. */
export let APP_UPDATE_MESSAGE = follow(() => t`New version available, tap to refresh.`, (words) => { APP_UPDATE_MESSAGE = words; });
