/**
 * @file MuteAlertsMenuItem.tsx
 * @description P1810: the Mute alerts / Unmute alerts menu item of a chat, in the list row's menu and the conversation header's menu.
 * The mirror agent's chat has no email alerts, so it shows nothing there. `ChatMuteAlertsItem` is the connected form: it reads and writes
 * the shared mute set, and (because menu content mounts only when open) loads that set on the first open.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { Bell, BellOff } from 'lucide-react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import type { ChatSummary } from '@/app/data/chat-mappers';
import { useChatAlertMutes } from './use-chat-alert-mutes';

export function MuteAlertsMenuItem({ chat, muted, onSelect }: { chat: Pick<ChatSummary, 'kind'>; muted: boolean; onSelect: () => void }) {
  useLanguage();
  if (chat.kind === 'mirror') return null;
  const Icon = muted ? Bell : BellOff;
  return (
    <DropdownMenuItem className="min-h-10" onSelect={onSelect}>
      <Icon className="mr-2 h-4 w-4" aria-hidden="true" />
      {muted ? t`Unmute alerts` : t`Mute alerts`}
    </DropdownMenuItem>
  );
}

export function ChatMuteAlertsItem({ chat }: { chat: Pick<ChatSummary, 'kind' | 'conversationId'> }) {
  useLanguage();
  const { muted, setMuted } = useChatAlertMutes();
  const isMuted = muted.has(chat.conversationId);
  return <MuteAlertsMenuItem chat={chat} muted={isMuted} onSelect={() => void setMuted(chat.conversationId, !isMuted)} />;
}
