import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { GlobeIcon, LockIcon } from 'lucide-react';
import type { StoryVisibility } from '@/app/types';

export const VISIBILITY_OPTIONS: {
  value: StoryVisibility;
  icon: typeof GlobeIcon;
  label: string;
  tooltip: string;
}[] = copyOf(() => ([
  { value: 'public', icon: GlobeIcon, label: t`Public`, tooltip: t`Anyone can view this.` },
  { value: 'private', icon: LockIcon, label: t`Private`, tooltip: t`Only people you share with can see this.` },
]));

/**
 * P1632 decision 33 (founder): a private story bound to a chat card reads "This chat" in place of "Private" (same lock icon), since every reader of the card can read it.
 * The description is the chat card's own audience line (P1631).
 */
export const CHAT_VISIBILITY = copyOf(() => ({ label: t`This chat`, description: t`Visible to you and everyone who can read this card.` } as const));
