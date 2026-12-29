/** P1945: the bottom "Go back" button's accessible name. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export let DEFAULT_BOTTOM_BACK_LABEL = follow(() => t`Go back from the end of the page`, (words) => { DEFAULT_BOTTOM_BACK_LABEL = words; });
