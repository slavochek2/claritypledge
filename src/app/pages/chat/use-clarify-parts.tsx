/**
 * P1631: what makes a mirror thread a Clarify thread: its root is a Clarify copy. Then the thread reads as one conversation in time order: the owner's typed messages, and the
 * Mirror's drafts drawn right after the message each follows (as `after` nodes of the message list). It names itself "Your Mirror" / "Only you see this", and takes a composer:
 * a message there refines the latest draft, or the card a "Mention in chat" pill names.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import type { PublishResult } from '@/app/data/clarify-service';
import { ClarifyDraftsView } from './ClarifyDrafts';
import { ClarifyPartner } from './ClarifyPartner';
import { ClarifyThreadFooter } from './ClarifyThreadFooter';
import { useClarifyThread } from './use-clarify-thread';
import { useClarifyActions } from './use-clarify-actions';
import { useClarifyTopics } from './use-clarify-topics';
import { useThreadTopicsOpen } from './use-topics-open';
import { registerClarifyThread, runOffer } from './clarify-run';
import { draftsByMessage, lastDraftPlace } from './clarify-timeline';
import { chooseState, choicesPlace, shownDrafts } from './clarify-topics-model';
import { footerSelf, storyThreadView } from './clarify-thread-view';
import { useOpeningShown } from './clarify-story-view';
import { useOpenMeetingChat } from './use-open-meeting-chat';
import { mirrorRole } from './chat-view-model';
import { CLARIFY_SUBTITLE, CLARIFY_TITLE } from './clarify-copy';

export const isClarifyRoot = (summary: Pick<ChatSummary, 'kind'>, root: ChatMessage | undefined): boolean =>
  summary.kind === 'mirror' && root?.kind === 'clarify' && !root.threadRootId && !root.isDeleted;

export function useClarifyParts(summary: ChatSummary, root: ChatMessage | undefined, userId: string, messages: ChatMessage[], onPublished?: (result: PublishResult, stay?: boolean) => void, autoFocus = false): {
  isClarify: boolean;
  headerTitle: ReactNode;
  /** The drafts drawn under the messages they follow, by message id; null when this is not a Clarify thread. */
  after: Record<string, ReactNode> | null;
  /** The thread's composer (the product's own), or null when this is not a Clarify thread. */
  footer: ReactNode;
} {
  const isClarify = isClarifyRoot(summary, root);
  const rootId = isClarify ? root?.id : undefined;
  // Registered in a layout effect: it runs in the commit, before paint and before any realtime callback can run, and render stays pure.
  useLayoutEffect(() => { if (rootId) registerClarifyThread(rootId); }, [rootId]);
  // one read of the drafts, shared by the list and the composer (which waits while a draft is being made)
  const threadRoot = rootId ?? null;
  const thread = useClarifyThread(threadRoot);
  const baseActions = useClarifyActions(rootId ?? '', thread.markQueued);
  // a published point: the caller gets the answer (which chat, which message, which thread) and shows the new card
  const actions = useMemo(() => ({
    ...baseActions,
    onPublished: (r: PublishResult) => {
      const offer = r.status === 'refused' ? undefined : r.offer;
      runOffer(offer);
      if (offer) baseActions.onChanged();
      onPublished?.(r, !!offer);
    },
  }), [baseActions, onPublished]);
  // the card a Mention in chat names: held here because the card (in the list) and the pill (in the composer) both show it
  const [mentionId, setMentionId] = useState<string | null>(null);
  const clearMention = useCallback(() => setMentionId(null), []);
  const { drafts: allDrafts, loaded } = thread;
  // P1733: the topic list, read again whenever the drafts change (no polling of its own)
  const topics = useClarifyTopics(threadRoot, allDrafts);
  // P1632 decision 34: a press that found several points keeps its own draft out of sight until the owner chooses
  const choose = chooseState(topics.set, allDrafts, topics.readState);
  const hiddenKey = choose.hiddenIds.join(',');
  const drafts = useMemo(() => shownDrafts(allDrafts, hiddenKey ? hiddenKey.split(',') : []), [allDrafts, hiddenKey]); // the key, not the array: a new one each render
  const topicsOpen = useThreadTopicsOpen(topics);
  // a mentioned card that was deleted takes its pill with it
  useEffect(() => {
    if (mentionId && loaded && !drafts.some((d) => d.id === mentionId)) setMentionId(null);
  }, [mentionId, loaded, drafts]);
  const view = isClarify && root ? storyThreadView(root, thread, drafts, messages, userId, choose.active) : null;
  // the opening question shows while the owner has said nothing and nothing is drafted
  const asked = view && drafts.length === 0 && !view.spoken ? view.question : null;
  useOpeningShown(rootId, loaded ? asked : null);
  const openChat = useOpenMeetingChat(drafts); // P1857 D98: once for the thread, not once per place its drafts are drawn
  if (!view || !root) return { isClarify: false, headerTitle: null, after: null, footer: null };
  const { start, existing, question, self, awaitingFirstReply } = view;
  const name = summary.title ?? mirrorRole();
  // the owner's own messages in this thread (and the root), the places a draft can follow
  const places = [root, ...messages.filter((m) => m.threadRootId === root.id && !m.isDeleted)];
  const placed = draftsByMessage(places, drafts);
  const lastPlace = lastDraftPlace(places, placed, drafts, root.id);
  // where the hidden press draft would be drawn: its choices go there
  const choosePlace = choicesPlace(places, allDrafts, choose, root.id);
  const after: Record<string, ReactNode> = {};
  for (const id of new Set([root.id, lastPlace, ...placed.keys(), ...[choosePlace].filter((x): x is string => x !== null)])) {
    after[id] = (
      <>
      {id === root.id && <ClarifyPartner start={thread.start} userId={userId} />}
      <ClarifyDraftsView
        drafts={placed.get(id) ?? []} all={drafts} loaded={loaded} failed={thread.failed} name={name} userId={userId}
        mentionedId={mentionId} onMention={setMentionId} actions={actions} onReload={() => void thread.reload()}
        start={start} question={asked} existingStoryId={existing} self={self}
        first={id === root.id} last={id === lastPlace} awaitingFirstReply={awaitingFirstReply}
        sourceTitle={root.forwardSnapshot?.conversationTitle} topics={topics} topicsOpen={topicsOpen} lastDrafts={placed.get(lastPlace)}
        chooseActive={choose.active} choosing={id === choosePlace} chooseBefore={choose.nextId} chooseReady={choose.ready} openChat={openChat}
      />
      </>
    );
  }
  const mentioned = drafts.find((d) => d.id === mentionId);
  return {
    isClarify,
    headerTitle: (
      <>
        <h2 className="truncate text-base font-semibold text-foreground">{CLARIFY_TITLE}</h2>
        <p className="truncate text-xs text-muted-foreground">{CLARIFY_SUBTITLE}</p>
      </>
    ),
    after,
    footer: (
      <ClarifyThreadFooter
        rootId={root.id} userId={userId} thread={thread} mentioned={mentioned} onClearMention={clearMention} autoFocus={autoFocus}
        startKind={start.startKind} quiet={!!question || !!existing} self={footerSelf(drafts, self)}
      />
    ),
  };
}
