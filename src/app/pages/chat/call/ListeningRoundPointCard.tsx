/**
 * @file ListeningRoundPointCard.tsx
 * @description P1725 (UAT round 2): the point a listening round is about, drawn as the real point
 * card (FeedPointCard): your own position buttons on the card, and the round partner's position
 * in the owner row above it (the Speaker's, for a watcher), as on a profile's points. A story topic keeps a
 * one-line preview.
 */
import { useLanguage } from '@/i18n/use-language';
import { TodaysStoryPage } from '@/app/pages/chat/clarify-story-start';
import { useContext, useEffect, useRef, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { FeedPointCard, type FeedPointCardOwner } from '@/app/components/feed/feed-point-card';
import { PointCardShell } from '@/app/components/shared/presentational/point-card-shell';
import { PointOwnerQuoteRow } from '@/app/components/shared/point-owner-header';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { PointWithUserPosition } from '@/app/types';
import { HIDE_CARD_CHROME } from '../AttachmentCard';
import { ChatContext } from '../chat-state';
import { keepPointRead, keptPointRead, forgetPointRead } from './listening-round-point-kept';
import { readRoundPoint } from './listening-round-point-read';
import { EVERY_WORD } from './use-topic-open';
import { liveOwnerRow, useLivePoint, withFresh } from '../use-live-point';

/** Metered-services rule 3: a hidden tab makes no requests; the reads wait until the tab is shown. */
function useTabVisible(): boolean {
  const read = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
  const [visible, setVisible] = useState(read);
  useEffect(() => {
    const onChange = () => setVisible(read());
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);
  return visible;
}

/** One settled read; `visit` counts arrivals at a key, so a read from an earlier visit to the same point is told apart. */
type PointRead = { key: string; visit: number; point: PointWithUserPosition | null; owner: FeedPointCardOwner | null; failed: boolean };

/**
 * Reads once per visit to a point, viewer and owner: the point with your position, and the owner row's position.
 * Each arrival at a key is a new visit, so coming back to a point always reads it again; meanwhile an earlier
 * visit's successful read stays on screen, and a failed one shows the loading placeholder rather than nothing.
 * A read in flight keeps going when the tab hides (it waits between requests) and is abandoned when the key
 * changes or the card unmounts.
 */
function useRoundPoint(pointId: string, viewerId: string) {
  const visible = useTabVisible();
  const key = `${pointId}|${viewerId}`;
  const ownerId = null; // P1772: the owner row comes from the live store, not this read
  // Adjusting state during render (React's pattern for state derived from props): a new key is a new visit.
  const [visit, setVisit] = useState({ key, n: 0 });
  if (visit.key !== key) setVisit({ key, n: visit.n + 1 });
  const [read, setRead] = useState<PointRead | null>(null);
  const inflight = useRef(new Map<string, AbortController>());
  useEffect(() => {
    const running = inflight.current;
    return () => { for (const c of running.values()) c.abort(); running.clear(); };
  }, []);
  const readThisVisit = read?.key === key && read.visit === visit.n;
  useEffect(() => {
    for (const [k, c] of inflight.current) {
      if (k !== key) { c.abort(); inflight.current.delete(k); }
    }
    if (!visible || readThisVisit || inflight.current.has(key)) return;
    const ctrl = new AbortController();
    inflight.current.set(key, ctrl);
    const n = visit.n;
    const settle = (next: Omit<PointRead, 'key' | 'visit'>) => {
      if (inflight.current.get(key) !== ctrl) return;
      inflight.current.delete(key);
      if (next.point) keepPointRead(key, { point: next.point, owner: next.owner });
      setRead({ key, visit: n, ...next });
    };
    void readRoundPoint(pointId, viewerId, ownerId, ctrl.signal).then(
      ({ point, owner }) => settle({ point, owner, failed: point === null }),
      () => { if (!ctrl.signal.aborted) settle({ point: null, owner: null, failed: true }); },
    );
  }, [key, visible, readThisVisit, visit.n, pointId, viewerId]);
  const fresh = readThisVisit ? read : null;
  const earlierSuccess = read?.key === key && !read.failed ? read : null;
  // P1767: the same point read a moment ago (the draft's card) shows at once while it is read again.
  const kept = keptPointRead(key);
  const shown = fresh ?? earlierSuccess ?? (read?.key === key ? null : kept);
  return { point: shown?.point ?? null, owner: shown?.owner ?? null, failed: fresh?.failed ?? false, key };
}

/** The card shows three lines of a long point and opens on "show more"; the round needs the rest of the room. Not where the
 *  person opened it from its line (D83). */
const THREE_LINES = `[&_[class*=line-clamp-]]:line-clamp-3 ${EVERY_WORD}`;

function asOwner(author: ChatAuthor | undefined): FeedPointCardOwner | undefined {
  if (!author) return undefined;
  return { id: author.id, name: author.name, avatarUrl: author.avatarUrl ?? undefined, avatarColor: author.avatarColor ?? undefined, hasPledged: author.hasPledged, position: null, isAgent: false };
}

/** The card's own shape while it is read (P1767): the words if they are known, and the buttons' place. */
function PointCardPlaceholder({ text, quoted, owner, loading }: { text: string | null; quoted: boolean; owner: FeedPointCardOwner | undefined; loading: boolean }) {
  return (
    <div data-testid={text ? 'listening-topic-preview' : 'listening-round-point-loading'} aria-busy={loading} className={`[&_[data-testid=point-owner-no-position]]:invisible ${EVERY_WORD}`}>
      <PointCardShell
        quoted={quoted}
        header={quoted && (owner ? <PointOwnerQuoteRow owner={owner} inList isAgent={false} identityPending={false} showEar={false} wrapName /> : <Skeleton className="mb-2 h-5 w-32" />)}
        statement={text
          ? <p className="line-clamp-3 min-w-0 flex-1 break-words text-base font-medium text-foreground">{text}</p>
          : <Skeleton className="h-12 flex-1" />}
      >
        {loading && <Skeleton className="mt-2 h-10 w-full" />}
      </PointCardShell>
    </div>
  );
}

/**
 * P1772: the shown person's position, live; "No position" (named from the call) when they hold none; no row when the read failed.
 * Until it is known the card keeps its placeholder, so the row does not pop in under a drawn card; the row kept from the draft's card
 * a moment ago (P1767) shows meanwhile.
 */
function useRoundOwner(pointId: string, viewerId: string, ownerId: string | null, key: string) {
  const chat = useContext(ChatContext);
  const authors = chat?.authors;
  const live = useLivePoint(pointId, viewerId, ownerId);
  const identity = ownerId ? authors?.[ownerId] : undefined;
  // A listener not yet in the chat's author cache: load them, so "No position" can still name them.
  const ensure = chat?.ensureAuthors;
  useEffect(() => {
    if (ownerId && !identity && document.visibilityState !== 'hidden') ensure?.([ownerId]);
  }, [ownerId, identity, ensure]);
  const owner = liveOwnerRow(live, identity);
  const failed = live.owner?.status === 'failed';
  const named = owner ?? (failed ? undefined : asOwner(identity));
  const settled = ownerId === null || (live.owner !== null && live.owner.status !== 'pending');
  const kept = keptPointRead(key)?.owner;
  const shownOwner = settled ? owner : keptOwnerFor(kept, ownerId);
  // Keeps the settled row with the point read (P1767), once per change of what it shows.
  const ownerSig = owner ? `${owner.id}|${owner.position ?? ''}|${owner.name}` : '';
  const ownerRef = useRef(owner);
  ownerRef.current = owner;
  useEffect(() => {
    const k = keptPointRead(key);
    if (k && settled && !failed) keepPointRead(key, { point: k.point, owner: ownerRef.current ?? null });
  }, [key, settled, failed, ownerSig]);
  return { live, named, shownOwner, ownerPending: !settled && !shownOwner };
}

function keptOwnerFor(kept: FeedPointCardOwner | null | undefined, ownerId: string | null): FeedPointCardOwner | undefined {
  return kept && kept.id === ownerId ? kept : undefined;
}

export function ListeningRoundPointCard({ pointId, viewerId, ownerId, fallbackText, onPositionSaved }: {
  pointId: string;
  viewerId: string;
  /** Whose position the owner row shows: your round partner's, or the Speaker's for a watcher. */
  ownerId: string | null;
  fallbackText: string | null;
  /** Called after a position save resolved (and the kept read was dropped). */
  onPositionSaved?: () => void;
}) {
  useLanguage();
  const { point: read, failed, key } = useRoundPoint(pointId, viewerId);
  const { live, named, shownOwner, ownerPending } = useRoundOwner(pointId, viewerId, ownerId, key);
  const point = read && !ownerPending ? withFresh(read, live.fresh) : null;
  if (!point) {
    // A failed read leaves the words, or nothing.
    if (failed && !fallbackText && !ownerPending) return null;
    return <PointCardPlaceholder text={fallbackText ?? read?.statement ?? null} quoted={ownerId !== null} owner={named} loading={!failed || ownerPending} />;
  }
  return (
    <div data-testid="listening-round-point-card" className={`${HIDE_CARD_CHROME} ${THREE_LINES}`}>
      {/* P1767: in a round the one thing to do on the card is your position, so no spread and no footer (they cost a scrollbar). P1632: a story from here opens today's page. */}
      <TodaysStoryPage.Provider value><FeedPointCard point={point} owner={shownOwner} spread={false} decideOnly onPositionSaved={() => { forgetPointRead(key); onPositionSaved?.(); }} /></TodaysStoryPage.Provider>
    </div>
  );
}
