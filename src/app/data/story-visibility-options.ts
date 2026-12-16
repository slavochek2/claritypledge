import { GlobeIcon, LockIcon } from 'lucide-react';
import type { StoryVisibility } from '@/app/types';

export const VISIBILITY_OPTIONS: {
  value: StoryVisibility;
  icon: typeof GlobeIcon;
  label: string;
  tooltip: string;
}[] = [
  { value: 'public', icon: GlobeIcon, label: 'Public', tooltip: 'Anyone can view this.' },
  { value: 'private', icon: LockIcon, label: 'Private', tooltip: 'Only people you share with can see this.' },
];

/**
 * P1632 decision 33 (founder): a private story bound to a chat card reads "This chat" in place of "Private" (same lock icon), since every reader of the card can read it.
 * The description is the chat card's own audience line (P1631).
 */
export const CHAT_VISIBILITY = { label: 'This chat', description: 'Visible to you and everyone who can read this card.' } as const;
