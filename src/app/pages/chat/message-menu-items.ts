/**
 * @file message-menu-items.ts
 * @description The one menu of a message: right-click, the ⋯ button and a phone's long press all open the same list, in this order: Clarify, Reply, Reply in thread, Forward,
 * Copy text, Report (on another person's message), Edit, Delete (the reactions strip sits above it, drawn by PopMenu). Each item shows only where it did before: no Clarify in the mirror itself or on the mirror's replies,
 * no Forward or Clarify on private items or voice notes, Edit and Delete only on your own words. The hover bar carries only Clarify and ⋯ (MessageToolbar).
 */
import { t } from '@lingui/core/macro';
import { Copy, Flag, Forward, MessageSquareText, Pencil, Reply, Trash2 } from 'lucide-react';
import type { ChatMessage } from '@/app/data/chat-service';
import type { MenuItem } from './chat-kit';
import { ClarifyMenuIcon } from './MessageParts';
import { copyableText, copyMessageText } from './message-copy';
import { isKnownPrivatePoint } from './private-point-cache';
import type { MessageActions } from './MessageRow';
import { rowClarifiable } from './row-clarifiable';
import { canReport } from '@/app/data/reports';
import { REPORT_MENU_LABEL } from '@/app/content/report-copy';

export interface MenuContext {
  server: ChatMessage | null;
  live: boolean;
  privateHere: boolean;
  agent: boolean;
  /** P1763: who is looking: Report shows for a signed-in viewer on someone else's message. */
  viewerId?: string | null;
  mine: boolean;
  ownerOnly: boolean;
  /** Never copied (forwarded or clarified): a private row or a voice note. Unset: derived from those two. */
  noCopy?: boolean;
  voiceNote: boolean;
  /** P1722: the viewer's Mirror chat: in it, Clarify is decided per message (row-clarifiable.ts). */
  mirrorChat?: { conversationId: string };
  /** Overrides the above (tests). */
  clarifiable?: boolean;
  actions: MessageActions;
  startEdit: (body: string) => void;
}

/** Clarify, then Reply, Reply in thread and Forward: a person's message only for the ones that copy it, never the agent's. */
function pushActionItems(c: MenuContext, server: NonNullable<MenuContext['server']>, items: MenuItem[]) {
  const { actions } = c;
  const noCopy = c.noCopy ?? (c.ownerOnly || c.voiceNote);
  if (!c.agent && actions.onClarify && (c.clarifiable ?? rowClarifiable(server, c.mirrorChat?.conversationId, c.mine, noCopy, actions.getLoaded))) {
    const clarify = actions.onClarify;
    items.push({ key: 'clarify', label: t`Clarify`, Icon: ClarifyMenuIcon, onSelect: () => clarify(server) });
  }
  items.push({ key: 'reply', label: t`Reply`, Icon: Reply, onSelect: () => actions.onReply(server) });
  if (!c.agent && actions.onThread && !server.threadRootId && !c.ownerOnly) {
    const open = actions.onThread;
    items.push({ key: 'thread', label: t`Reply in thread`, Icon: MessageSquareText, onSelect: () => open(server) });
  }
  const privatePoint = server.attachmentKind === 'point' && isKnownPrivatePoint(server.attachmentId); // P1631: a private point is never forwarded
  // P1631: a whole-chat Clarify root holds no words of anyone's; a forward of it would arrive in another chat as a removed message
  const chatScopeRoot = server.forwardSnapshot?.scope === 'chat' || server.forwardSnapshot?.scope === 'recording';
  if (!c.agent && !noCopy && !privatePoint && !chatScopeRoot) items.push({ key: 'forward', label: t`Forward`, Icon: Forward, onSelect: () => actions.onForward(server) });
}

export function buildMenuItems(c: MenuContext): MenuItem[] {
  const { server, actions } = c;
  const items: MenuItem[] = [];
  // A private row shown in a channel takes no actions there; a mirror reply can only be quoted (never forwarded,
  // clarified, edited or deleted: it is its owner's alone, and the server refuses any copy of it).
  if (!server || !c.live || c.privateHere) return items;
  pushActionItems(c, server, items);
  const text = copyableText(server);
  if (text !== null) items.push({ key: 'copy', label: t`Copy text`, Icon: Copy, onSelect: () => void copyMessageText(text) });
  // P1763: Report sits after Copy, on another person's message (or an agent's post). Never on a system line, one's own
  // words, or a row of the viewer's own mirror.
  const inOwnMirror = !!c.mirrorChat && server.conversationId === c.mirrorChat.conversationId;
  if (actions.onReport && !server.systemKind && !inOwnMirror && canReport(c.viewerId, server.authorId)) {
    const report = actions.onReport;
    items.push({ key: 'report', label: REPORT_MENU_LABEL, Icon: Flag, onSelect: () => report(server) });
  }
  if (c.mine && !c.agent) {
    if (!c.voiceNote) items.push({ key: 'edit', label: t`Edit`, Icon: Pencil, onSelect: () => c.startEdit(server.body ?? '') });
    items.push({ key: 'delete', label: t`Delete`, Icon: Trash2, onSelect: () => actions.onDelete(server), danger: true });
  }
  return items;
}
