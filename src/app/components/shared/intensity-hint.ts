import { t } from '@lingui/core/macro';

/** P1371: names the gesture that opens the levels of a position. Unsure has no levels, so nobody asks for its hint. */
export const tapAgainHint = (group: 'agree' | 'disagree' | 'unsure'): string =>
  group === 'agree' ? t`Tap again if you agree only Somewhat, or Strongly` : t`Tap again if you disagree only Somewhat, or Strongly`;
