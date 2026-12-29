/** P1945: the consent sentence for screen readers. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export let TERMS_CONSENT_LINE = follow(
  () => t`Our Terms and Privacy Policy are updated. To continue, you need to agree to them.`,
  (words) => { TERMS_CONSENT_LINE = words; },
);
