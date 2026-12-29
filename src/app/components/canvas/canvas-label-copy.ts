/** P1945: the canvas's one-word labels, which follow the language. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export let DRAFT_TAG_LABEL = follow(() => t`Draft`, (words) => { DRAFT_TAG_LABEL = words; });
export let MENTION_IN_CHAT_LABEL = follow(() => t`Mention`, (words) => { MENTION_IN_CHAT_LABEL = words; });
export let MENTIONED_LABEL = follow(() => t`Mentioned`, (words) => { MENTIONED_LABEL = words; });
