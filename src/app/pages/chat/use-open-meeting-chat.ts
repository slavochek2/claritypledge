/**
 * @file use-open-meeting-chat.ts
 * @description P1857 round 7, D98: after a publish in a call, "Open meeting chat" opens the call's Meeting chat on what this
 * thread published there. Outside a call, or with nothing of this thread in Meeting chat, there is no such button.
 */
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { useListeningGameContext } from './call/ListeningGameContext';
import { endLine, meetingChatCard } from './clarify-story-lines';

/** The press that opens Meeting chat on this thread's newest published card (in its thread, when it went into one), or undefined when there
 *  is none to open. The card comes with the thread's drafts, so the press reads nothing and waits for nothing. Called once per thread
 *  (use-clarify-parts) and handed to every place its drafts are drawn in. */
export function useOpenMeetingChat(all: readonly ClarifyDraft[]): (() => void) | undefined {
  const game = useListeningGameContext();
  const target = meetingChatCard(all, game?.meetingChatId);
  const open = game?.openMeetingChat;
  if (!open || !target) return undefined;
  return () => open(target.messageId, target.threadRootId);
}

/** With no Another point to offer, "Open meeting chat" stands alone at the end, once everything is published. */
export function aloneMeetingChat(openChat: (() => void) | undefined, another: boolean, last: boolean | undefined, all: ClarifyDraft[]) {
  return !another && last && endLine(all) ? openChat : undefined;
}
