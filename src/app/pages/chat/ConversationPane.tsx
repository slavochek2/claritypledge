/**
 * @file ConversationPane.tsx
 * @description P1512: one open conversation — header, messages, composer.
 *
 * The URL owns which conversation (and thread) is open, so Back works. Opening a conversation marks
 * it read (while the tab is visible) and keeps marking it read as messages arrive.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useRoomCall } from '@/app/contexts/call-context';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { type ChatMessage, type ChatSummary } from '@/app/data/chat-service';
import type { Shareable } from '@/app/data/chat-ui-helpers';
import type { CallRequestState } from '@/app/data/chat-call-requests';
import { ConversationDialogs } from './ConversationDialogs';
import { useConversationDialogs } from './use-conversation-dialogs';
import { ComposerBlocked } from './ComposerBlocked';
import { useConversationRead } from './use-conversation-read';
import { Composer, type MentionEntry } from './Composer';
import { MessageList } from './MessageList';
import { MeetingChatWaiting } from './meeting/MeetingChatWaiting';
import { ConversationTop } from './MyRounds';
import { PendingQuote } from './PendingQuote';
import { useMembershipLines } from './group/use-membership-lines';
import { InlineError, MessagesSkeleton, MirrorMark } from './chat-kit';
import { useMirror, useRestoreMirrorStatuses } from './mirror-state';
import { useMentionPeople } from './use-mention-people';
import { useMirrorAsks } from './use-mirror-asks';
import { conversationCopy } from './conversation-derived';
import { useOpenHitThread } from './use-open-hit-thread';
import { ClarifyUpload } from './ClarifyUpload';
import { CanvasPlusMenu } from './CanvasPlusMenu';
import { NewPointMenu } from './NewPointMenu';
import { useClarifyAvailable } from './use-clarify-availability';
import { takeComposerFocus, useBack, useChatNavigate, useLeaveChat } from './chat-hooks';
import { useMissingChatRecheck } from './ensure-chat-listed';
import { useChat } from './chat-state';
import { chatErrorText, chatPath, chatTitle, hasWayBackElsewhere, isChannel, mirrorRole } from './chat-view-model';
import { useConversationMessages } from './use-conversation';
import { useMessageActions } from './use-message-actions';
import { ClarifyCountsScope } from './ClarifyCountsScope';
import { useVoiceSender } from './use-voice-sender';
import { useConversationPhotos } from './use-photo-stager';
import { usePointListeningSummariesLoader } from '@/app/hooks/use-point-listening-summaries';
import { PointListeningSummariesContext, useListeningGameContext } from './call/ListeningGameContext';

function extractEventPointIds(kind: ChatSummary['kind'], messages: readonly ChatMessage[]): string[] {
  if (kind !== 'event') return [];
  const ids: string[] = [];
  for (const m of messages) {
    if (m.attachmentKind === 'point' && m.attachmentId && !m.isDeleted) ids.push(m.attachmentId);
  }
  return ids;
}

function useEventPointSummaries(
  conversationId: string,
  kind: ChatSummary['kind'],
  messages: readonly ChatMessage[],
  paneVisible: boolean,
  onOpenRoundThread: (rootId: string) => void,
) {
  const pointIds = useMemo(() => extractEventPointIds(kind, messages), [kind, messages]);
  const summariesByPoint = usePointListeningSummariesLoader(conversationId, pointIds, kind === 'event' && paneVisible);
  return useMemo(() => ({ summariesByPoint, onOpenRoundThread }), [summariesByPoint, onOpenRoundThread]);
}

interface Props {
  conversationId: string;
  /** From a search hit (?m=): scroll to and flash this message. */
  highlightId: string | null;
  /** False while CSS hides this pane (a phone showing a thread): nothing here may count as seen. */
  paneVisible: boolean;
  /** A thread is open beside (or over) this chat: this pane offers no filled primary, so a canvas thread's action is the only one (P955). */
  threadOpen?: boolean;
  /** P1711 D24: inside the call screen's chat panel: no header (the screen has its own), and it is the copy that reads. */
  embedded?: boolean;
}

/** 3c X3: the + of the composer: the mirror's canvas menu, or New point elsewhere. A private @mirror ask hides the paperclip, so it hides this too. */
function composerPlus(summary: ChatSummary, privateTo: MentionEntry | null, newPoint: boolean) {
  if (privateTo) return undefined;
  if (summary.kind === 'mirror') return <CanvasPlusMenu conversationId={summary.conversationId} />;
  // P1631: "New point" in an ordinary chat when Clarify drafting is on; P1775: whatever the chat holds (the server makes an anchor-less thread in the Mirror)
  return newPoint ? <NewPointMenu conversationId={summary.conversationId} /> : undefined;
}

/** P1632: the Mirror's upload, first in its composer row (upload, paperclip, +) while Clarify drafting is on; never on a private ask. */
function composerFirst(summary: ChatSummary, privateTo: MentionEntry | null, clarifyOn: boolean) {
  return summary.kind === 'mirror' && clarifyOn && !privateTo ? <ClarifyUpload /> : undefined;
}

/** P1520: a private question to the viewer's own mirror. Nothing is written to this channel. */
function askMirror(mirror: NonNullable<ReturnType<typeof useMirror>>, conversationId: string, body: string) {
  return mirror.ask(conversationId, body).then(
    () => true,
    (e) => {
      toast.error(chatErrorText(e, t`Could not ask your mirror agent. Try again.`));
      return false;
    },
  );
}

/** The @ picker's one entry: the viewer's own mirror (P1520). */
function useMirrorMention(on: boolean, title: string | null | undefined) {
  const language = useLanguage();
  return useMemo<MentionEntry[] | undefined>(
    () =>
      on
        ? [{
            id: 'mirror',
            label: title ?? mirrorRole(),
            detail: title ? t`${mirrorRole()} (private)` : t`private`,
            mark: <MirrorMark size="sm" />,
            keywords: ['mirror', t`mirror agent`, t`your mirror agent`],
          }]
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- language: the words made inside follow it
    [on, title, language],
  );
}

/** The list says who may send: canSend is false once either side blocked the other (never which), blockedByMe says it was this person (offer Unblock), and an erased account has no id. */
function sendRestriction(summary: ChatSummary) {
  const blocked = summary.kind === 'dm' && summary.blockedByMe;
  const unavailable = summary.kind === 'dm' && !summary.other?.id;
  const cannotSend = summary.kind === 'dm' && !summary.canSend && !blocked && !unavailable;
  return { blocked, unavailable, cannotSend };
}

/** The mirror gets its face the first time its owner opens it; its statuses are restored from the rows shown. */
function useMirrorOnOpen(summary: ChatSummary, mirror: ReturnType<typeof useMirror>, rows: Parameters<typeof useRestoreMirrorStatuses>[0], userId: string) {
  const ensurePortrait = mirror?.ensurePortrait;
  useEffect(() => {
    if (summary.kind === 'mirror') ensurePortrait?.();
  }, [summary.kind, ensurePortrait]);
  useRestoreMirrorStatuses(rows, userId);
}

function unblockPerson(unblock: (id: string) => Promise<unknown>, other: ChatSummary['other']) {
  if (!other?.id) return;
  unblock(other.id).then(
    () => toast(t`Unblocked ${other.name}`),
    (e) => toast.error(chatErrorText(e)),
  );
}

/** A link to a chat the person cannot open (never existed, or access ended). */
function Unavailable() {
  const back = useBack();
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-6 text-center" data-testid="chat-unavailable">
      <p className="text-sm text-muted-foreground"><Trans>This chat isn&apos;t available. It may not exist, or you may no longer have access to it.</Trans></p>
      <Button variant="outline" className="min-h-10" onClick={back}>
        <Trans>Back to chats</Trans>
      </Button>
    </div>
  );
}

export function ConversationPane({ conversationId, highlightId, paneVisible, threadOpen = false, embedded = false }: Props) {
  useLanguage();
  const chat = useChat();
  const summary = chat.chats.find((c) => c.conversationId === conversationId);
  // P1803: a ready list that lacks this chat may just predate it: read the list once more before saying "not available".
  const { phase: recheck, retry: recheckAgain } = useMissingChatRecheck(conversationId, !summary && chat.status === 'ready', chat.refresh);
  if (!summary) {
    if (chat.status === 'loading' || (chat.status === 'ready' && recheck === 'checking')) {
      return (
        <div className="flex min-h-0 flex-1 flex-col">
          <MessagesSkeleton />
        </div>
      );
    }
    if (chat.status === 'error') return <InlineError message={t`Could not load this chat. Try again.`} onRetry={() => void chat.refresh()} />;
    if (recheck === 'failed') return <InlineError message={t`Could not load this chat. Try again.`} onRetry={recheckAgain} />;
    return <Unavailable />;
  }
  return (
    <ClarifyCountsScope key={conversationId} conversationId={conversationId} enabled={summary.kind === 'mirror'}>
      <ConversationBody key={conversationId} summary={summary} highlightId={highlightId} paneVisible={paneVisible} threadOpen={threadOpen} embedded={embedded} />
    </ClarifyCountsScope>
  );
}

/** P1711 D24: the call screen covers this page (and this is not the call screen's own embedded copy). */
function useCoveredByCall(embedded: boolean): boolean {
  return useRoomCall()?.screenOpen === true && !embedded;
}

/** The mirror's greeting above its messages; other chats have none. */
function mirrorLead(summary: ChatSummary, secondary: boolean, onName: () => void) {
  return summary.kind === 'mirror' ? <MirrorGreeting title={summary.title} onName={onName} secondary={secondary} /> : undefined;
}

/** The chat header's menu actions. Review round 4 (quality ratchet): kept out of ConversationBody. */
function useHeaderActions(summary: ChatSummary, onBack: () => void, onMarkUnread: () => void, d: ReturnType<typeof useConversationDialogs>, onJumpTo: (id: string) => void) {
  const chat = useChat();
  const leave = useLeaveChat();
  const conversationId = summary.conversationId;
  return {
    onBack,
    onArchive: () => {
      const next = !summary.archived;
      // The chat leaves the list: step back to the list (or replace with it), so Back never returns to it.
      if (next) leave();
      void chat.setArchived(conversationId, next);
    },
    onMarkUnread,
    onBlock: () => d.setBlocking(true),
    onReport: () => d.setReporting(true),
    onUnblock: () => unblockPerson(chat.unblock, summary.other),
    onRename: () => d.setRenaming(true),
    onRequestCall: (state: CallRequestState | null) => d.setCallRequest({ state }),
    onJumpTo,
    onMirrorInfo: summary.kind === 'mirror' ? () => d.setInfoOpen(true) : undefined,
  };
}

/** P1711: a direct chat's call lines call back, except in the call screen's own chat panel, where the call is already on
 *  (review round 5, Gemini 9). */
function callsBack(summary: ChatSummary, embedded: boolean): boolean {
  return summary.kind === 'dm' && !embedded;
}

interface BodyProps { summary: ChatSummary; highlightId: string | null; paneVisible: boolean; threadOpen: boolean; embedded: boolean }

function ConversationBody({ summary, highlightId, paneVisible, threadOpen, embedded }: BodyProps) {
  useLanguage();
  const chat = useChat();
  const go = useChatNavigate();
  const conversationId = summary.conversationId;
  const channel = isChannel(summary);
  const conv = useConversationMessages({ conversationId, withThreads: true });
  useMembershipLines(summary, embedded, conv);
  const clarifyOn = useClarifyAvailable(summary);
  const mirror = useMirror();
  const mirrorOn = mirror?.enabled === true;
  // P1520: the viewer's own private asks in this channel (rows of their mirror), and the @ picker's one entry.
  const privateRows = useMirrorAsks(conversationId, channel && mirrorOn);
  const mirrorChat = chat.chats.find((c) => c.kind === 'mirror');
  const [privateTo, setPrivateTo] = useState<MentionEntry | null>(null);
  const mirrorMention = useMirrorMention(channel && mirrorOn, mirrorChat?.title);
  const { entries: mentions, load: loadPeople, loading: peopleLoading } = useMentionPeople(conversationId, summary.kind, mirrorMention); // P1521

  useMirrorOnOpen(summary, mirror, summary.kind === 'mirror' ? conv.server : channel ? privateRows : null, chat.userId);

  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  // Opened by Clarify or the New message picker: the cursor goes straight into the composer (asked for once, see chat-hooks).
  useEffect(() => {
    if (takeComposerFocus(conversationId)) setFocusToken((t) => t + 1);
  }, [conversationId]);
  const d = useConversationDialogs();
  const [staged, setStaged] = useState<Shareable | null>(null);
  const [target, setTarget] = useState<string | null>(highlightId);

  const other = summary.other;
  const { blocked, unavailable, cannotSend } = sendRestriction(summary);

  useOpenHitThread(highlightId, conversationId, go);
  useEffect(() => setTarget(highlightId), [highlightId]);

  const onReply = useCallback((m: ChatMessage) => {
    setReplyTo(m);
    setFocusToken((t) => t + 1);
  }, []);
  const lgCtx = useListeningGameContext();
  // The thread opens on top of this chat; inside an embedded call panel/drawer, keep the call open instead of navigating.
  const onThread = useCallback(
    (m: ChatMessage) => {
      if (embedded && lgCtx?.openThreadInCall) {
        lgCtx.openThreadInCall(m.id);
        return;
      }
      go(chatPath(conversationId, { rootId: m.id }));
    },
    [embedded, lgCtx, go, conversationId],
  );
  const openRoundThreadById = useCallback(
    (rootId: string) => {
      if (embedded && lgCtx?.openThreadInCall) {
        lgCtx.openThreadInCall(rootId);
        return;
      }
      go(chatPath(conversationId, { rootId }));
    },
    [embedded, lgCtx, go, conversationId],
  );
  const { actions, dialogs } = useMessageActions({ summary, conv, onReply, onThread });

  const pointSummariesValue = useEventPointSummaries(conversationId, summary.kind, conv.server, paneVisible, openRoundThreadById);
  // P1711 D24: while the call screen covers this page, the page counts as not visible, so messages that arrive during the
  // call stay unread until the call's chat panel (the embedded copy) or the chat itself is shown.
  const covered = useCoveredByCall(embedded);
  useConversationRead(summary, conv, paneVisible && !covered);

  const { placeholder, empty } = conversationCopy(summary);

  // P1576: voice notes go to this conversation, as a reply when one is pending. The mirror takes them too: it answers once the transcript exists.
  const sendVoice = useVoiceSender(conversationId, true, undefined, replyTo?.id, () => setReplyTo(null));
  const photos = useConversationPhotos(conversationId, summary.kind, replyTo, () => setReplyTo(null)); // P1813
  const back = useBack();
  const cameFromElsewhere = hasWayBackElsewhere(useLocation().state);
  // P1946: cleared first, so asking for the same message twice scrolls twice.
  const jumpTo = (id: string) => { setTarget(null); setTimeout(() => setTarget(id), 0); };
  const headerActions = useHeaderActions(summary, back, actions.onMarkUnread, d, jumpTo);

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col" data-testid="conversation" data-chat-open={conversationId}>
      {!embedded && <ConversationTop summary={summary} blocked={blocked} actions={headerActions} cameFromElsewhere={cameFromElsewhere} paneVisible={paneVisible && !covered} />}
      <MeetingChatWaiting kind={summary.kind} embedded={!!embedded} conversationId={conversationId} />
      <PointListeningSummariesContext.Provider value={pointSummariesValue}>
        <MessageList
          conv={conv}
          actions={actions}
          viewerId={chat.userId}
          authors={chat.authors}
          label={t`Messages`}
          direct={callsBack(summary, embedded)}
          chatName={chatTitle(summary)}
          targetId={target}
          empty={empty}
          lead={mirrorLead(summary, threadOpen, () => d.setRenaming(true))}
          privateRows={channel && mirrorOn ? privateRows : undefined}
        />
      </PointListeningSummariesContext.Provider>
      {blocked || unavailable || cannotSend ? (
        <ComposerBlocked unavailable={unavailable} cannotSend={cannotSend} blocked={blocked} otherName={other?.name} onUnblock={headerActions.onUnblock} />
      ) : (
        <Composer
          // A private ask has its own draft: text typed for the mirror can never reappear in the channel's composer.
          draftKey={`${chat.userId}:${conversationId}${privateTo ? ':private' : ''}`}
          placeholder={placeholder}
          focusToken={focusToken}
          autoFocus
          onAttach={privateTo ? undefined : () => d.setAttaching(true)}
          photos={photos}
          // 3c X3: the owner's mirror chat's main composer only, hidden where the paperclip is hidden
          leading={composerPlus(summary, privateTo, clarifyOn)}
          // P1632: the Mirror's upload opens the row (upload, paperclip, +), hidden where the paperclip is hidden
          first={composerFirst(summary, privateTo, clarifyOn)}
          staged={staged}
          onUnstage={() => setStaged(null)}
          quote={<PendingQuote replyTo={replyTo} authors={chat.authors} onClearReply={() => setReplyTo(null)} />}
          mentions={mentions}
          onMentionStart={loadPeople}
          mentionsLoading={peopleLoading}
          onVoiceNote={sendVoice}
          privateTo={privateTo}
          onPrivateChange={(entry) => {
            setPrivateTo(entry);
            if (entry) {
              setReplyTo(null); // a private ask is never a reply in the channel
              setStaged(null);
            }
          }}
          onSend={(body, attachment) => {
            if (privateTo && mirror && body) return askMirror(mirror, conversationId, body);
            void conv.send({
              body,
              replyToId: replyTo?.id,
              attachment: attachment ? { kind: attachment.kind, id: attachment.id } : undefined,
            });
            setReplyTo(null);
            setStaged(null);
          }}
        />
      )}
      {dialogs}
      <ConversationDialogs
        summary={summary}
        d={d}
        onPick={(s) => {
          setStaged(s);
          setFocusToken((t) => t + 1);
        }}
      />
    </div>
  );
}

/**
 * P1554: the mirror speaks first. Its greeting is always the first message in its chat (drawn here, never stored, so the
 * mirror never reads it back), and while it has no name the greeting keeps the one "Give me a name" button. With a thread
 * open beside the chat the thread's action leads, so the button is an outline (`secondary`, P955).
 */
function MirrorGreeting({ title, onName, secondary }: { title: string | null | undefined; onName: () => void; secondary: boolean }) {
  useLanguage();
  const painting = useMirror()?.portraitStatus === 'painting';
  return (
    <div className="mx-2 flex gap-2.5 px-2 pb-1.5 pt-2.5" data-testid="mirror-welcome">
      <div className="w-9 shrink-0">
        <MirrorMark size="md" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-baseline text-[15px] leading-6">
          <span className="min-w-0 truncate font-semibold text-foreground">{title ?? mirrorRole()}</span>
          {title && <span className="shrink-0 whitespace-pre text-xs text-muted-foreground"> · {mirrorRole()}</span>}
        </div>
        <p className="whitespace-pre-wrap break-words text-[15px] leading-[22px] text-foreground">
          {title ? t`Hi, I'm ${title}, your mirror agent. Tell me what's on your mind.` : t`Hi, I'm your mirror agent. Want to give me a name? Or just tell me what's on your mind.`}
        </p>
        {painting && (
          <p role="status" className="mt-1 text-xs text-muted-foreground" data-testid="mirror-painting">
            <Trans>Painting my portrait…</Trans>
          </p>
        )}
        {!title && (
          <Button variant={secondary ? 'outline' : 'default'} className="mt-2 min-h-10" data-testid="mirror-give-name" onClick={onName}>
            <Trans>Give me a name</Trans>
          </Button>
        )}
      </div>
    </div>
  );
}
