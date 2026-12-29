import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { PositionType } from '@/app/types';

// Short labels for active button display (intensity notation).
// Lives outside PositionButton.tsx so callers don't trip react-refresh.
export const POSITION_SHORT_LABELS: Record<PositionType, string> = copyOf(() => ({
  strongly_disagree: 'Disagree+',
  disagree: t`Disagree`,
  somewhat_disagree: 'Disagree−',
  unsure: t`Unsure`,
  somewhat_agree: 'Agree−',
  agree: t`Agree`,
  strongly_agree: 'Agree+',
}));
