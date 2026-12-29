/** P1945: the standard 10-minute commitment text. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export let PARTNER_COMMITMENT_TEXT = follow(
  () => t`For the next 10 minutes, I commit to genuinely trying to understand your perspective—not to agree with it, but to understand it as you mean it—before sharing my own.`,
  (words) => { PARTNER_COMMITMENT_TEXT = words; },
);
