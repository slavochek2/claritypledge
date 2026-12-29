import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import type { ChatSummary } from '@/app/data/chat-service';
import { ChannelMark, MirrorMark, PersonMark } from './chat-kit';

/** The small mark in front of a chat's name, by the kind of chat. */
export function ChatMark({ chat }: { chat: ChatSummary }) {
  useLanguage();
  if (chat.kind === 'mirror') return <MirrorMark size="sm" />;
  if (chat.kind === 'dm') return <PersonMark person={chat.other ?? { name: t`Deleted user`, deleted: true }} size="sm" />;
  return <ChannelMark kind={chat.kind} size="sm" />;
}
