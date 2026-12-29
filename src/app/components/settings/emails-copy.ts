/** P1815: copy and links shared by the Settings Emails section and the unsubscribe page. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export let ALWAYS_SENT_LINE =
  follow(() => t`Sign-in links, registration confirmations and changes to your events are always sent.`, (words) => { ALWAYS_SENT_LINE = words; });
