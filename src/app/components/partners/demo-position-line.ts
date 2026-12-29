import { t } from '@lingui/core/macro';

/** The position taken in a demo round, on its result line. */
export function demoPositionLine(position: 'agree' | 'disagree' | 'skip'): string {
  if (position === 'agree') return t`Position: agree`;
  return position === 'disagree' ? t`Position: disagree` : t`Position: skip`;
}
