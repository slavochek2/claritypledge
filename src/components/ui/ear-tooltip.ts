/**
 * @file ear-tooltip.ts
 * P940: single source for the ear-badge tooltip copy. Used by EarBadge and by the
 * inline ear badges on profile/point/event surfaces so the copy can never drift.
 *
 * An ear = a rated explain-back (the speaker rated the listener's paraphrase), counted
 * per distinct story — NOT a "verified understanding" credibility claim.
 */
import { plural, t } from '@lingui/core/macro';
export function earTooltip(count: number, name: string, isOwner = false): string {
  if (count === 0) return t`No explain-backs rated yet`;
  if (isOwner) {
    return plural(count, {
      one: 'You have done # rated explain-back — paraphrasing story authors back to them',
      other: 'You have done # rated explain-backs — paraphrasing story authors back to them',
    });
  }
  const firstName = name.split(' ')[0] as string; // split always yields a first part
  return plural(count, {
    one: `${firstName} has done # rated explain-back — paraphrasing story authors back to them`,
    other: `${firstName} has done # rated explain-backs — paraphrasing story authors back to them`,
  });
}
