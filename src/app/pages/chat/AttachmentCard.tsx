/**
 * @file AttachmentCard.tsx
 * @description P1512: a point or story attached to a message, rendered with the app's own feed
 * cards. Only the id is stored in the message: the item is fetched through the reader's access,
 * so a reader who cannot see it gets "Not available to you" instead of someone else's copy.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { TodaysStoryPage } from '@/app/pages/chat/clarify-story-start';
import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { FeedPointCard } from '@/app/components/feed/feed-point-card';
import { FeedStoryCard } from '@/app/components/feed/feed-story-card';
import { loadAttachment, type Shareable } from '@/app/data/chat-ui-helpers';
import type { ChatAttachmentKind } from '@/app/data/chat-mappers';
import { Button } from '@/components/ui/button';
import type { PointWithUserPosition, PositionType } from '@/app/types';
import { ArtifactAttachmentCard } from './ArtifactAttachmentCard';
import { PrivatePointAttachment } from './PrivatePointAttachment';
import { notePrivatePoint } from './private-point-cache';
import { AttachmentSkeleton } from './AttachmentSkeleton';
import { CanvasRootCard } from './CanvasRootCard';
import { CanvasVersionCard } from './CanvasVersionCard';
import { ATTACHMENT_NOTE as NOTE } from './artifact-card-style';
import { useCanvasRenamed } from './use-canvas-renamed';
import { useListeningGameContext, usePointListeningSummaries } from './call/ListeningGameContext';
import { PointListeningResult } from './call/PointListeningResult';
import { StoryAsk } from './call/StoryAsk';
import { ChatContext } from './chat-state';
import { liveOwnerRow, useLivePoint, useOnScreen, withFresh } from './use-live-point';
import { couldNotLoadKind } from '@/app/components/shared/kind-labels';

type State = { status: 'loading' } | { status: 'error' } | { status: 'missing' } | { status: 'ready'; item: Shareable };

/** A read that has not answered by now is a failure, not a skeleton forever. */
export const ATTACHMENT_TIMEOUT_MS = 20_000;

/** Whether the browser says it has a connection (and when that changes). */
function useOnline(): boolean {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/**
 * The cards carry authoring chrome (their ⋯ menu, a story's "+ Add a point") that has no place on
 * a card sitting in a conversation: Delete from inside a chat is not what anyone expects there.
 */
export const HIDE_CARD_CHROME = "[&_[data-card-menu]]:hidden [&_[data-add-point]]:hidden";
/** P1722: a public point card in a chat keeps its ⋯ (Share only, FeedPointCard `shareOnly`); the story invitation stays hidden. */
const HIDE_CARD_CHROME_KEEP_SHARE = "[&_[data-add-point]]:hidden";

/** The canvas a ready canvas-version card shows (null: nothing to follow). */
function shownCanvasId(state: State): string | null {
  return state.status === 'ready' ? state.item.canvasVersion?.canvasId ?? null : null;
}

/** A quiet re-read's answer: it replaces the card only when it is still the latest read and found something; otherwise the card stays as it is. */
function swapIn(now: State, item: Shareable | null, latest: boolean): State {
  return item && latest ? { status: 'ready', item } : now;
}

/**
 * `rootId` (3c X10): the message this card is the root of, when it is the first message of a canvas thread: the card then says what THAT thread's draft is, from the chat's ONE
 * batched read of its drafts (CanvasRootCard), not from a read of its own. `count`: that root's reply count (a new reply tells it to read again).
 * `compact`: drawn inside a quote block (a forwarded or clarified message): the compact standard card, no vote buttons
 * and no Retry button (a quote can itself be a button, and buttons do not nest).
 */
export function AttachmentCard(props: { kind: ChatAttachmentKind; id: string; viewerId: string; compact?: boolean; rootId?: string; count?: number; conversationId?: string; messageId?: string; sharedBy?: string | null }) {
  if (props.kind === 'canvas_version' && props.rootId && !props.compact) return <CanvasRootCard rootId={props.rootId} versionId={props.id} viewerId={props.viewerId} count={props.count} />;
  // P1545: canvases and letters have their own reader-judged card; points and stories keep the feed cards.
  if (props.kind === 'canvas' || props.kind === 'letter') return <ArtifactAttachmentCard {...props} kind={props.kind} />;
  return <FeedItemAttachmentCard {...props} />;
}

/**
 * P1772: the card's live positions while it is on screen: the re-read counts and own position, and the shown person's row (the sender of a
 * public point's message; named from the message when they hold none). A private card's 1:1 row is read by PrivatePointAttachment.
 */
function useSharedPointLive(read: PointWithUserPosition, viewerId: string, shownId: string | null, enabled: boolean, box: HTMLDivElement | null) {
  const onScreen = useOnScreen(box);
  const chat = useContext(ChatContext);
  const authors = chat?.authors;
  // The sender may not be loaded yet (the Points panel lists older shares): ask for them, so "No position" can name them.
  const ensure = chat?.ensureAuthors;
  const unknown = !!shownId && !authors?.[shownId];
  useEffect(() => {
    // Never from a hidden tab (metered-services rule 3); the card asks again when it is next on screen.
    if (unknown && shownId && enabled && onScreen && document.visibilityState !== 'hidden') ensure?.([shownId]);
  }, [unknown, shownId, ensure, enabled, onScreen]);
  const live = useLivePoint(enabled ? read.id : null, viewerId, shownId, onScreen);
  return { point: withFresh(read, live.fresh), owner: shownId ? liveOwnerRow(live, authors?.[shownId]) : undefined, onScreen };
}

/** A public point is the feed card; a private one (published from Clarify) is the chat's own card, and is never forwarded. */
function PointAttachmentBody({ point: read, viewerId, compact, conversationId, messageId, sharedBy }: { point: PointWithUserPosition; viewerId: string; compact: boolean; conversationId?: string; messageId?: string; sharedBy?: string | null }) {
  useLanguage();
  const isPrivate = read.visibility === 'private';
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const { point, owner, onScreen } = useSharedPointLive(read, viewerId, compact || isPrivate ? null : sharedBy ?? null, !compact, box);
  const lgCtx = useListeningGameContext();
  const { summaries, onOpenRoundThread } = usePointListeningSummaries(point.id);
  // Round 7, D90: the position the card shows now (null once removed); unknown until the card says, then the read's.
  const [shown, setShown] = useState<boolean | null>(null);
  useEffect(() => {
    if (isPrivate) notePrivatePoint(point.id);
  }, [isPrivate, point.id]);
  const hasPosition = shown ?? Boolean(point.userPosition?.position);
  const canStartRound = Boolean(
    !compact &&
      lgCtx?.canAsk &&
      hasPosition &&
      lgCtx.startFromPoint,
  );
  const handlePosition = useCallback((p: PositionType | null) => setShown(p !== null), []);
  const card = !isPrivate || compact
    ? <FeedPointCard point={point} owner={owner} compact={compact} shareOnly onPositionChange={handlePosition} />
    : <PrivatePointAttachment point={point} conversationId={conversationId} messageId={messageId} onPositionChange={handlePosition} viewerId={viewerId} active={onScreen} />;
  if (compact) return card;
  return (
    <div ref={setBox}>
      {card}
      <PointListeningResult
        pointId={point.id}
        summaries={summaries}
        canStartRound={canStartRound}
        onStartRound={canStartRound ? () => lgCtx?.startFromPoint?.(point.id) : undefined}
        onOpenRoundThread={onOpenRoundThread}
      />
    </div>
  );
}

/** A loaded attachment drawn as its card. A public point keeps its ⋯ (Share only, P1722); every other card has its chrome hidden. */
function ReadyAttachment({ kind, item, viewerId, compact, conversationId, messageId, sharedBy }: { kind: ChatAttachmentKind; item: Shareable; viewerId: string; compact: boolean; conversationId?: string; messageId?: string; sharedBy?: string | null }) {
  const drawable = (item.kind === 'point' && item.point) || (item.kind === 'story' && item.story) || (item.kind === 'canvas_version' && item.canvasVersion);
  if (!drawable) return <p className={`${NOTE} min-h-10 italic`}><Trans>Not available to you</Trans></p>;
  if (item.kind === 'canvas_version' && item.canvasVersion) return <CanvasVersionCard data={item.canvasVersion} compact={compact} />;
  const shareable = item.kind === 'point' && item.point?.visibility === 'public' && !compact;
  return (
    <TodaysStoryPage.Provider value>
    <div className={`mt-1 w-full max-w-md ${shareable ? HIDE_CARD_CHROME_KEEP_SHARE : HIDE_CARD_CHROME}`} data-testid={`attachment-${kind}`}>
      {item.kind === 'point' && item.point && <PointAttachmentBody point={item.point} viewerId={viewerId} compact={compact} conversationId={conversationId} messageId={messageId} sharedBy={sharedBy} />}
      {item.kind === 'story' && item.story && <FeedStoryCard story={item.story} linkedPoints={item.linkedPoints} currentUserId={viewerId} compact={compact} inChat />}
      {item.kind === 'story' && item.story && !compact && <StoryAsk storyId={item.story.id} authorId={item.story.authorId} viewerId={viewerId} />}
    </div>
    </TodaysStoryPage.Provider>
  );
}

function FeedItemAttachmentCard({ kind, id, viewerId, compact = false, conversationId, messageId, sharedBy }: { kind: ChatAttachmentKind; id: string; viewerId: string; compact?: boolean; conversationId?: string; messageId?: string; sharedBy?: string | null }) {
  useLanguage();
  const [state, setState] = useState<State>({ status: 'loading' });
  const online = useOnline();
  // One generation per card: every read takes the next number, and only the read holding the current
  // number may touch the state. A timeout, a Retry, a reconnect and an unmount each move it on, so a
  // request that answers late (after its own timeout or after a successful Retry) is ignored.
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const invalidate = useCallback(() => {
    generation.current += 1;
    clearTimeout(timer.current);
  }, []);
  const load = useCallback(() => {
    invalidate();
    const mine = generation.current;
    const current = () => generation.current === mine;
    setState({ status: 'loading' });
    timer.current = setTimeout(() => {
      if (!current()) return;
      invalidate();
      setState({ status: 'error' });
    }, ATTACHMENT_TIMEOUT_MS);
    loadAttachment(kind, id, viewerId).then(
      (item) => {
        if (!current()) return;
        clearTimeout(timer.current);
        setState(item ? { status: 'ready', item } : { status: 'missing' });
      },
      () => {
        if (!current()) return;
        clearTimeout(timer.current);
        setState({ status: 'error' });
      },
    );
  }, [kind, id, viewerId, invalidate]);
  useEffect(() => {
    load();
    return invalidate;
  }, [load, invalidate]);
  // Back online: a card that never loaded tries again by itself.
  const wasOffline = useRef(false);
  const settled = useRef(false);
  settled.current = state.status === 'ready' || state.status === 'missing';
  useEffect(() => {
    if (!online) wasOffline.current = true;
    else if (wasOffline.current) {
      wasOffline.current = false;
      if (!settled.current) load();
    }
  }, [online, load]);

  // A confirmed rename of the canvas this card shows: read again and swap the card in when it answers (nothing changes if that read fails).
  useCanvasRenamed(shownCanvasId(state), () => {
    invalidate();
    const mine = generation.current;
    loadAttachment(kind, id, viewerId).then((item) => setState((now) => swapIn(now, item, generation.current === mine)), () => undefined);
  });

  if (state.status === 'ready') return <ReadyAttachment kind={kind} item={state.item} viewerId={viewerId} compact={compact} conversationId={conversationId} messageId={messageId} sharedBy={sharedBy} />;
  if (state.status === 'missing') {
    return <p className={`${NOTE} min-h-10 italic`}><Trans>Not available to you</Trans></p>;
  }
  if (!online) {
    return (
      <p className={`${NOTE} min-h-10`} data-testid="attachment-offline">
        <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
        <Trans>Available when you&apos;re back online</Trans>
      </p>
    );
  }
  if (state.status === 'error') {
    return (
      <div className={`${NOTE} py-1`} data-testid="attachment-error">
        <span className="min-w-0 flex-1">{couldNotLoadKind(kind)}</span>
        {!compact && (
          <Button variant="ghost" className="min-h-10 text-blue-700 hover:bg-blue-50 hover:text-blue-700" onClick={() => void load()}>
            <Trans>Retry</Trans>
          </Button>
        )}
      </div>
    );
  }
  return <AttachmentSkeleton kind={kind} card={kind === 'canvas_version'} />;
}
