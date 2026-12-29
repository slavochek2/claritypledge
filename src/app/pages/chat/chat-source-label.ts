/**
 * @file chat-source-label.ts
 * @description Where a clarified copy came from, as the clarifier saw it. Split out of chat-view-model.ts, which is
 * over its size limit and may not grow; chat-view-model.ts re-exports it so callers keep one import.
 */

/**
 * Where a clarified copy came from, as the clarifier saw it, to follow "from ": "your chat with Ada" for a 1:1,
 * the channel or event title for a channel.
 */
import { t } from '@lingui/core/macro';
export function sourceLabel(kind: string | null, title: string | null): string {
  if (kind === 'dm') return title ? t`your chat with ${title}` : t`your chat`;
  if (title) return title;
  switch (kind) {
    case 'group':
      return t`a group chat`;
    case 'event':
      return t`an event chat`;
    case 'mirror':
      return t`your mirror agent`;
    case 'circle':
      return t`a meeting`;
    default:
      return t`a chat`;
  }
}
