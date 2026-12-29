/**
 * P1512: values the conversation pane derives from its summary and its messages (moved out of ConversationPane unchanged):
 * the composer's hint and empty-state line for each kind of conversation, and the message "read through".
 */
import { t } from '@lingui/core/macro';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import { compareMessages } from './chat-view-model';

/**
 * "Through" is a message id, never a time: created_at has microseconds a JS Date cannot say, and a time just short of the
 * newest message would leave it unread and ask again, forever.
 */
export function readThroughId(server: ChatMessage[], listed: ChatSummary['lastMessage']): string | undefined {
  const shownNewest = [...server].reverse().find((m) => !m.threadRootId);
  return listed && (!shownNewest || compareMessages(listed, shownNewest) >= 0) ? listed.id : shownNewest?.id;
}

export function conversationCopy(summary: ChatSummary): { placeholder: string; empty: string | null } {
  const other = summary.other;
  const first = (other?.name ?? '').split(' ')[0] ?? '';
  const orgName = summary.org?.name;
  const title = summary.title?.trim();
  const placeholder =
    summary.kind === 'dm' ? (first ? t`Message ${first}` : t`Message them`)
      : summary.kind === 'group' ? (orgName != null ? t`Message ${orgName}` : t`Message the group`)
        : summary.kind === 'event' ? t`Message participants`
          : summary.kind === 'circle' ? (title ? t`Message ${title}` : t`Message Meeting`)
            : t`Write to your mirror agent`;
  const empty =
    summary.kind === 'dm'
      ? (first ? t`No messages yet. Say hello to ${first}.` : t`No messages yet. Say hello.`)
      : summary.kind === 'mirror'
        ? null
        : t`No messages yet.`;
  return { placeholder, empty };
}
