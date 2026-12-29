/**
 * @file ThreadPanel.tsx
 * @description P1512: a message's thread — the root, then its replies, with its own composer.
 * A right-hand panel from lg up; the whole screen on a phone. Every chat has threads (P1546: 1:1s
 * and the mirror too); in the mirror, the mirror agent answers inside the thread it was asked in.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useCallback, useState, type ComponentProps, type ReactNode } from 'react';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import { canvasThreadFlags } from './canvas-thread-flags';
import type { CanvasWorkspaceProps } from './canvas-send-slot';
import { Composer } from './Composer';
import { MessageList } from './MessageList';
import { ThreadHeader } from './ThreadHeader';
import { useRevealPublished } from './use-reveal-published';
import { useChat } from './chat-state';
import { useRestoreMirrorStatuses } from './mirror-state';
import { useCanvasParts } from './use-canvas-parts';
import { useClarifyParts } from './use-clarify-parts';
import { isClarifyThread } from './clarify-run';
import { useReportRunActive } from './use-canvas-pane';
import { useRetiredCanvasThread } from './use-retired-canvas-thread';
import { Skeleton } from '@/components/ui/skeleton';
import { chatTitle } from './chat-view-model';
import { useConversationMessages } from './use-conversation';
import { useMessageActions } from './use-message-actions';
import { useMentionPeople } from './use-mention-people';
import { useThreadMentionsRead } from './use-thread-mentions-read';
import { useThreadVoice } from './use-thread-voice';
import { EventRoomLink } from './EventRoomLink';
import { useClarifyLayout } from './use-clarify-layout';
import { useThreadClose } from './use-thread-close';
import { isListeningRoundSystemKind } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call/call-listening-copy';
import { isKnownRoundRoot } from './call/known-round-roots';
import { ListeningRoundThreadView } from './call/ListeningRoundThreadView';

/** Why this thread takes no replies, or null. */
function threadBlockedReason(canSend: boolean, rootDeleted: boolean): string | null {
  if (!canSend) return t`You cannot send messages in this chat.`;
  return rootDeleted ? t`The first message of this thread was deleted, so it can't take new replies.` : null;
}

/** W0: an old canvas-thread address, held back while it resolves to the canvas. */
function RetiredThread() {
  useLanguage();
  return (
    <section aria-label={t`Thread`} data-testid="thread-retired" aria-busy="true" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background px-4 py-6 lg:w-[400px] lg:flex-none lg:border-l xl:w-[440px]">
      <Skeleton className="h-5 w-2/3" />
      <span className="sr-only"><Trans>Opening your canvas</Trans></span>
    </section>
  );
}

/** The thread's bottom: why it takes no replies, the canvas's own closed/cap line, or the composer. */
function ThreadFooter({ summary, blockedReason, canvas, draftKey, focusToken, focusable, sendPlain, sendVoice }: {
  summary: ChatSummary;
  blockedReason: string | null;
  canvas: ReturnType<typeof useCanvasParts>;
  draftKey: string;
  focusToken: number;
  focusable: boolean;
  sendPlain: (body: string | null) => void;
  sendVoice: ComponentProps<typeof Composer>['onVoiceNote'];
}) {
  useLanguage();
  const { entries: mentions, load: loadPeople, loading: peopleLoading } = useMentionPeople(summary.conversationId, summary.kind); // P1521
  if (blockedReason) {
    return (
      <div className="shrink-0 border-t px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" data-testid="thread-composer-blocked">
        <p className="text-sm text-muted-foreground">{blockedReason}</p>
      </div>
    );
  }
  return canvas.closedLine ?? canvas.capNotice ?? (
    <Composer
      waiting={canvas.waiting}
      draftKey={draftKey}
      placeholder={canvas.replyHint ?? t`Reply in thread`}
      focusToken={focusToken}
      autoFocus={focusable}
      onSend={(body) => (canvas.send && body ? canvas.send(body) : sendPlain(body))}
      onVoiceNote={sendVoice}
      mentions={mentions}
      onMentionStart={loadPeople}
      mentionsLoading={peopleLoading}
      leading={canvas.leading}
    />
  );
}

interface ThreadPanelProps {
  summary: ChatSummary;
  rootId: string;
  highlightId: string | null;
  /** Closes the panel where it is not the chat's own route (the canvas page): replaces the chat's Back. */
  onClose?: () => void;
  /** P1631: the thread fills the left area beside the Clarify Mirror (from 1280px); its header's "← Chat" calls this, and so does a thread that turns out unavailable. */
  onBackToChat?: () => void;
  /**
   * P1631 (AC 137): the Clarify Mirror beside its source: full screen with Back below 1280px, a 440px right panel from 1280px. Known before the root
   * is read; a Clarify thread opened from the Mirror chat itself gets the same once its root is read.
   */
  clarifyPanel?: boolean;
  /** P1631: told whether this thread is a Clarify thread: null while its root is being read, then true or false (the page covers itself behind one below 1280px). */
  onClarifyThread?: (isClarify: boolean | null) => void;
  /** In the canvas workspace the pane is sized by its frame (full width below 1280px, 440px beside the canvas), not by this panel. */
  fill?: boolean;
  /** The workspace's Publish spot reads "Updating…" while a run goes: told whenever that changes. */
  onRunActive?: (active: boolean) => void;
  /** False while the panel is out of reach (the workspace's hidden pane below 1280px): it must not take focus on mount. */
  focusable?: boolean;
  /** A menu or action beside the title, before the close button (the canvas workspace no longer uses it: its Discard moved to the page header, 3c X6). */
  headerActions?: ReactNode;
  /** W8: the canvas's shown name for an update draft's header (the owner's rename); absent: its tag's title. */
  canvasTitle?: string;
  /** The canvas workspace names its panel itself (3c X8: the mirror agent's face and name): it replaces the thread's own header title. */
  panelTitle?: ReactNode;
  /** P1857 round 2 (D27, D30): the thread is inside a call's side panel; see ThreadHeader. `headless` (D57): the tab it
   *  stands in names it and has the way back. `listTop` (D129): the first thing in the scrolling part. */
  inCallPanel?: { closePanel?: () => void; headless?: boolean; listTop?: ReactNode };
  /** The canvas workspace's own props for the thread it hosts (its presence: a canvas draft's thread from the first render, before the root has loaded; and the cap's words). */
  workspace?: CanvasWorkspaceProps;
}

export function ThreadPanel({ summary, rootId, highlightId, onClose, onBackToChat, clarifyPanel = false, onClarifyThread, fill = false, onRunActive, focusable = true, headerActions, canvasTitle, panelTitle, workspace, inCallPanel }: ThreadPanelProps) {
  useLanguage();
  const chat = useChat();
  const conversationId = summary.conversationId;
  const conv = useConversationMessages({ conversationId, threadRootId: rootId });
  // P1546: a mirror thread's own questions get their thinking / failed state back after a reload.
  useRestoreMirrorStatuses(summary.kind === 'mirror' ? conv.server : null, chat.userId);
  // P1521: the call screen's own thread is not covered by the call, unless its panel is hidden (P1857 keeps it mounted).
  useThreadMentionsRead(summary, rootId, conv, Boolean(inCallPanel) && focusable);
  const [focusToken, setFocusToken] = useState(0);
  // Every Reply inside a thread is a reply to the thread: it just moves focus to the field.
  const onReply = useCallback((_m: ChatMessage) => setFocusToken((t) => t + 1), []);
  const { actions, dialogs } = useMessageActions({ summary, conv, onReply });
  const close = useThreadClose(conv.status, onClose, onBackToChat); // closes itself when the thread does not exist for this person
  const root = conv.server.find((m) => m.id === rootId);
  const rootDeleted = !!root?.isDeleted;
  // P1536: a thread that starts with a canvas version is a canvas draft's thread (the draft is read from the database).
  const { canvasRoot, rootPending } = canvasThreadFlags({ kind: summary.kind, root, status: conv.status, fromWorkspace: !!workspace });
  const ownerSlug = chat.authors[chat.userId]?.slug;
  const sendPlain = useCallback((body: string | null) => void conv.send({ body }), [conv]);
  const canvas = useCanvasParts({ canvasRoot, rootPending, sendPlain, workspace, rootId, messages: conv.server, userId: chat.userId, ownerSlug, mirror: summary, canvasTitle, openCanvasFrom: fill ? null : (root?.attachmentId ?? null) });
  // W0: outside the workspace (`fill`) a canvas thread is an old address; it resolves to the canvas, and is held back meanwhile.
  const retired = useRetiredCanvasThread({ enabled: !fill, canvasRoot, ownerSlug, address: canvas.address });
  const runActive = canvas.runActive;
  useReportRunActive(runActive, onRunActive);
  // P1576: a voice note sent here is a reply in this thread; in a canvas draft's thread (3c X9) it is the draft's update (use-thread-voice).
  const sendVoice = useThreadVoice(conversationId, rootId, canvasRoot, rootPending, canvas.voice);
  const blockedReason = threadBlockedReason(summary.canSend, rootDeleted);
  const clarifyPending = summary.kind === 'mirror' && !root && isClarifyThread(rootId); // P1632: registered at the start, before the root is read
  // P1631: a Clarify thread shows its drafts under the source copy; its composer refines the latest draft or adds another.
  const reveal = useRevealPublished(); // after a publish: the chat or thread with the new card focused; the Clarify panel closes with it
  const clarify = useClarifyParts(summary, root, chat.userId, conv.server, reveal, focusable);
  const layout = useClarifyLayout({ summary, status: conv.status, isClarify: clarify.isClarify, clarifyPanel, fill, leftArea: !!onBackToChat, onClarifyThread });
  const isListeningRound = isListeningRoundSystemKind(root?.systemKind) || isKnownRoundRoot(rootId);

  if (retired) return <RetiredThread />;

  return (
    <ThreadPanelShell
      isListeningRound={isListeningRound}
      summary={summary}
      conversationId={conversationId}
      rootId={rootId}
      highlightId={highlightId}
      panelClass={layout.panelClass}
      scrollerClassName={layout.scrollerClassName}
      asClarify={layout.asClarify}
      close={close}
      onBackToChat={onBackToChat}
      inCallPanel={inCallPanel}
      headerActions={headerActions}
      fill={fill}
      headerTitle={panelTitle ?? canvas.headerTitle ?? clarify.headerTitle}
      conv={conv}
      actions={actions}
      viewerId={chat.userId}
      authors={chat.authors}
      canvasRoot={canvasRoot}
      canvas={canvas}
      clarify={clarify}
      blockedReason={blockedReason}
      clarifyPending={clarifyPending}
      focusToken={focusToken}
      focusable={focusable}
      sendPlain={sendPlain}
      sendVoice={sendVoice}
      dialogs={dialogs}
    />
  );
}

function ThreadPanelShell({
  isListeningRound,
  summary,
  conversationId,
  rootId,
  highlightId,
  panelClass,
  scrollerClassName,
  asClarify,
  close,
  onBackToChat,
  inCallPanel,
  headerActions,
  fill,
  headerTitle,
  conv,
  actions,
  viewerId,
  authors,
  canvasRoot,
  canvas,
  clarify,
  blockedReason,
  clarifyPending,
  focusToken,
  focusable,
  sendPlain,
  sendVoice,
  dialogs,
}: {
  isListeningRound: boolean;
  summary: ChatSummary;
  conversationId: string;
  rootId: string;
  highlightId: string | null;
  panelClass: string;
  scrollerClassName?: string;
  asClarify: boolean;
  close: () => void;
  onBackToChat?: () => void;
  inCallPanel?: ThreadPanelProps['inCallPanel'];
  headerActions?: React.ReactNode;
  fill: boolean;
  headerTitle?: React.ReactNode;
  conv: ReturnType<typeof useConversationMessages>;
  actions: ReturnType<typeof useMessageActions>['actions'];
  viewerId: string;
  authors: ReturnType<typeof useChat>['authors'];
  canvasRoot: boolean;
  canvas: ReturnType<typeof useCanvasParts>;
  clarify: ReturnType<typeof useClarifyParts>;
  blockedReason: string | null;
  /** P1632: a Clarify thread just started whose root is not read yet: no plain box meanwhile. */
  clarifyPending: boolean;
  focusToken: number;
  focusable: boolean;
  sendPlain: ComponentProps<typeof ThreadFooter>['sendPlain'];
  sendVoice: ComponentProps<typeof ThreadFooter>['sendVoice'];
  dialogs: ReactNode;
}) {
  useLanguage();
  const label = isListeningRound ? LISTENING_GAME_UI.roundThreadTitle : t`Thread`;
  return (
    <section aria-label={label} data-testid="thread-panel" className={panelClass}>
      {!isListeningRound && !inCallPanel?.headless && (
        <ThreadHeader onClose={close} onBackToChat={onBackToChat} inCallPanel={inCallPanel} clarifyPanel={asClarify} menu={<><EventRoomLink chat={summary} />{headerActions}</>} workspace={fill ? 'draft' : undefined}>
          {headerTitle ?? (
            <>
              <h2 className="truncate text-base font-semibold text-foreground">{label}</h2>
              <p className="truncate text-xs text-muted-foreground">{chatTitle(summary)}</p>
            </>
          )}
        </ThreadHeader>
      )}
      {isListeningRound ? (
        <ListeningRoundThreadView
          conversationId={conversationId}
          rootId={rootId}
          viewerId={viewerId}
          authors={authors}
          onBackToChat={onBackToChat}
          onClose={close}
          closePanel={inCallPanel?.closePanel}
        />
      ) : (
        <>
          <MessageList
            conv={conv}
            actions={actions}
            viewerId={viewerId}
            authors={authors}
            label={t`Thread messages`}
            targetId={highlightId}
            empty={canvasRoot ? null : t`This thread is empty.`}
            top={inCallPanel?.listTop}
            inThread
            earlierLabel={t`Load earlier replies`}
            {...canvas.list}
            trailing={canvas.trailing}
            after={clarify.after ?? canvas.after}
            scrollerClassName={scrollerClassName}
          />
          {canvas.readState}
          {clarify.isClarify && !blockedReason ? clarify.footer : clarifyPending ? (
            // P1632: the owner just started this Clarify thread; its root is not read yet, so no box here: words typed now would go out as a plain chat message
            <div className="shrink-0 border-t px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]" data-testid="thread-composer-pending" aria-busy="true">
              <Skeleton className="h-10 w-full" />
            </div>
          ) : (
            <ThreadFooter
              summary={summary}
              blockedReason={blockedReason}
              canvas={canvas}
              draftKey={`${viewerId}:${conversationId}:${rootId}`}
              focusToken={focusToken}
              focusable={focusable}
              sendPlain={sendPlain}
              sendVoice={sendVoice}
            />
          )}
          {dialogs}
        </>
      )}
    </section>
  );
}
