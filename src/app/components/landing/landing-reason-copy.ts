/** P1945: sentences two landing sections take as defaults, which follow the language. */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';

export let HOSPITAL_MAINTAIN_TEXT = follow(() => t`New staff onboard fast, digitally.`, (words) => { HOSPITAL_MAINTAIN_TEXT = words; });
export let NEUTRAL_MAINTAIN_TEXT = follow(() => t`New joiners onboard fast, digitally.`, (words) => { NEUTRAL_MAINTAIN_TEXT = words; });
export let HOSPITAL_HIERARCHY_TEXT = follow(
  () => t`Asking how much someone really understood feels awkward, especially across seniority. Read-back covers clinical orders, not everyday talk.`,
  (words) => { HOSPITAL_HIERARCHY_TEXT = words; },
);
export let NEUTRAL_HIERARCHY_TEXT = follow(
  () => t`Asking how much someone really understood feels awkward, especially across seniority.`,
  (words) => { NEUTRAL_HIERARCHY_TEXT = words; },
);
