/** P1945: the meeting principle's title and question, which follow the language. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export let PRINCIPLE_TITLE = follow(() => t`Clarity Meeting Principle`, (words) => { PRINCIPLE_TITLE = words; });
export let UNDERSTANDING_QUESTION =
  follow(() => t`How much do you think you understand your conversation partner's intended meaning behind this principle?`, (words) => { UNDERSTANDING_QUESTION = words; });
