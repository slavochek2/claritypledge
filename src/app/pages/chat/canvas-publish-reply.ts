/**
 * @file canvas-publish-reply.ts
 * @description P1536 W4: finding the Publish reply of a canvas thread. It is the mirror's (no author) message that opens with
 * "Published vN." (canvas_draft_publish posts it into the draft's thread). Its "Open canvas" is drawn by PublishReplyOpen.
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { ChatMessage } from '@/app/data/chat-service';

export let OPEN_CANVAS_LABEL = follow(() => t`Open canvas`, (words) => { OPEN_CANVAS_LABEL = words; });

const PUBLISH_REPLY = /^Published v\d+\./;

export const findPublishReply = (messages: ChatMessage[]): ChatMessage | null =>
  messages.find((m) => m.kind === 'agent' && !m.authorId && !m.isDeleted && PUBLISH_REPLY.test(m.body ?? '')) ?? null;
