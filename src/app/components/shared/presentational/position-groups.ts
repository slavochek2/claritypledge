/**
 * P1445 D — the position control's groups and labels, shared by the presentational PositionButtons
 * and CP's single PositionButton (a constants module of its own, so both component files only export
 * components — react-refresh).
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { PositionType, PositionButtonGroup } from '@/app/types';
import { Check, X, HelpCircle } from 'lucide-react';

// Position labels for display (full - used in dropdowns)
export const POSITION_LABELS: Record<PositionType, string> = copyOf(() => ({
  strongly_disagree: t`Strongly Disagree`,
  disagree: t`Disagree`,
  somewhat_disagree: t`Somewhat Disagree`,
  unsure: t`Unsure`,
  somewhat_agree: t`Somewhat Agree`,
  agree: t`Agree`,
  strongly_agree: t`Strongly Agree`,
}));


// Button group configuration
export interface ButtonGroupConfig {
  label: string;
  icon: typeof Check;
  defaultPosition: PositionType;
  positions: PositionType[];
  activeClass: string;
  inactiveClass: string;
}

export const BUTTON_GROUPS: Record<PositionButtonGroup, ButtonGroupConfig> = copyOf(() => ({
  disagree: {
    label: t`Disagree`,
    icon: X,
    defaultPosition: 'disagree',
    positions: ['somewhat_disagree', 'disagree', 'strongly_disagree'],
    activeClass: 'bg-blue-600 text-white',
    inactiveClass: 'bg-white text-gray-700 hover:bg-gray-50',
  },
  unsure: {
    label: t`Unsure`,
    icon: HelpCircle,
    defaultPosition: 'unsure',
    positions: ['unsure'],
    activeClass: 'bg-blue-600 text-white',
    inactiveClass: 'bg-white text-gray-700 hover:bg-gray-50',
  },
  agree: {
    label: t`Agree`,
    icon: Check,
    defaultPosition: 'agree',
    positions: ['somewhat_agree', 'agree', 'strongly_agree'],
    activeClass: 'bg-blue-600 text-white',
    inactiveClass: 'bg-white text-gray-700 hover:bg-gray-50',
  },
}));

