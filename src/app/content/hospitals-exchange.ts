/** P1506 — the 3-second exchange copy, from the hospital brochure (English page). The nurse
 *  explains and checks; the doctor receives, since paraphrasing is the harder side for them.
 *  The verified result, the time and the way to close the gap are system messages in the chat. */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const EXCHANGE_COPY = copyOf(() => ({
  m1: t`From 0 to 10, how much do you think you understand my intended meaning?`,
  m2: "8",
  m3: t`Thanks. I’d guess you got about 4.`,
  verified: t`Verified understanding: 4, the lower number.`,
  revealed: t`Gap revealed in 3 seconds.`,
  close: t`To close it, Dr. Mai explains back what they understood and you correct. Or move on if the stakes are low.`,
} as const));
