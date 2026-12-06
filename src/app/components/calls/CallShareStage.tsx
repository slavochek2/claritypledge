/**
 * @file CallShareStage.tsx
 * @description P1780: the call screen while someone shares their screen.
 *
 * - Viewer, no round: the share takes the main area, never cropped (object-contain). People are a paged strip beside it
 *   on a wide screen and above it on a phone. Swiping the strip pages it; the share does not move.
 * - Viewer, round, wide screen: the share on one side, the two players' tiles stacked on the other at a size where their
 *   cards and bells work; a watcher's own bell gets its own place under them (`ring`).
 * - Viewer, round, phone: the call's own round layout, unchanged, plus one line (absolute, so the number and Submit do
 *   not move). Pressing it opens the share full screen; Back returns to the round.
 * - The sharer: the call as it looks today plus a notice, never their own screen (it would mirror itself).
 * - A phone held sideways keeps the phone layout (touch-only and short), although it is wider than 640px.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Maximize2, MonitorUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { CallShare, CallTile, UseCall } from '@/lib/calls/use-call';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { CallTileView } from './call-tile';
import { TrackVideo } from './CallVideo';
import { buildTileListeningProps, type StageListeningExtras } from './call-stage-listening';
import { useSharePhoneLayout } from './call-share-layout';

const STRIP_PAGE_WIDE = 4;
const STRIP_PAGE_PHONE = 3;
const SWIPE_THRESHOLD_PX = 40;

/** The shared picture, whole (never cropped). Without a track (not yet received, or paused off screen): a line. */
export function SharePicture({ share, className }: { share: CallShare; className?: string }) {
  return (
    <div data-testid="call-share" aria-label={ROOM_CALL_COPY.isSharing(share.name)} className={cn('relative flex h-full w-full items-center justify-center bg-black', className)}>
      {share.video
        ? <TrackVideo track={share.video} className="object-contain" />
        : <p className="px-4 text-center text-sm text-white/70">{ROOM_CALL_COPY.shareLoading}</p>}
    </div>
  );
}

/** The sharer's own notice, with Stop. Shown instead of their own screen. */
export function SharerNotice({ call }: { call: UseCall }) {
  return (
    <div data-testid="call-sharer-notice" role="status" className="pointer-events-auto flex max-w-[calc(100%-1rem)] items-center gap-2 rounded-full bg-neutral-800/95 py-1 pl-3 pr-1 text-xs font-medium text-white shadow-lg backdrop-blur sm:text-sm">
      <MonitorUp className="h-4 w-4 shrink-0 text-blue-300" aria-hidden="true" />
      <span className="min-w-0 truncate">{ROOM_CALL_COPY.youAreSharing}</span>
      <Button type="button" size="sm" data-testid="call-sharer-stop" className="min-h-10 shrink-0 rounded-full" disabled={call.sharePending} onClick={() => void call.toggleShare()}>
        {ROOM_CALL_COPY.stopSharing}
      </Button>
    </div>
  );
}

/** Phone, during a round: one line saying who shares; pressing it opens the share. */
export function ShareLine({ share, onOpen }: { share: CallShare; onOpen: () => void }) {
  return (
    <button
      type="button"
      data-testid="call-share-line"
      onClick={onOpen}
      className="pointer-events-auto flex min-h-10 max-w-[calc(100%-1rem)] items-center gap-2 rounded-full border border-blue-400 bg-neutral-900/90 px-3 text-xs font-semibold text-white shadow-md backdrop-blur focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
    >
      <MonitorUp className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{ROOM_CALL_COPY.isSharing(share.name)}</span>
      <Maximize2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
    </button>
  );
}

/** The share full screen, fitted to the width; pinch to zoom; Back returns. */
export function ShareFullscreen({ share, onBack }: { share: CallShare; onBack: () => void }) {
  // Focus: Back on open, kept there (it is the only control), and returned to the opener on close. The opener is read
  // during the first render, before anything in the dialog takes focus (review round 4).
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
    // The opener can be gone (the share ended while open): the call's share button, else the page, takes focus.
    return () => {
      const target = opener?.isConnected ? opener : document.querySelector<HTMLElement>('[data-testid="chat-call-share"]');
      target?.focus();
    };
  }, [opener]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack();
      else if (e.key === 'Tab') { e.preventDefault(); back.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);
  return (
    <div data-testid="call-share-fullscreen" role="dialog" aria-modal="true" aria-label={ROOM_CALL_COPY.isSharing(share.name)} className="fixed inset-0 z-50 flex flex-col bg-black">
      <div className="flex shrink-0 items-center gap-2 p-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Button type="button" variant="outline" data-testid="call-share-back" ref={back} className="min-h-10" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          {ROOM_CALL_COPY.backToCall}
        </Button>
        <span className="min-w-0 truncate text-xs text-white/80">{ROOM_CALL_COPY.isSharing(share.name)}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto" style={{ touchAction: 'pinch-zoom pan-x pan-y' }}>
        <SharePicture share={share} />
      </div>
    </div>
  );
}

function selfFirst(tiles: CallTile[]): CallTile[] {
  const self = tiles.find((t) => t.isLocal);
  return self ? [self, ...tiles.filter((t) => t !== self)] : tiles;
}

/** The people beside (wide) or above (phone) the share, paged with their own smaller page size. */
function PeopleStrip({ tiles, phone, listening, userId, authorNames, extras }: {
  tiles: CallTile[];
  phone: boolean;
  listening?: ListeningGameState;
  userId?: string | null;
  authorNames: Record<string, string>;
  extras: StageListeningExtras;
}) {
  const [page, setPage] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const pageSize = phone ? STRIP_PAGE_PHONE : STRIP_PAGE_WIDE;
  const totalPages = Math.max(1, Math.ceil(tiles.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const visible = tiles.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => { touchStartX.current = e.touches[0]?.clientX ?? null; };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartX.current === null || totalPages <= 1) return;
    const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
    touchStartX.current = null;
    if (dx < -SWIPE_THRESHOLD_PX) setPage((p) => Math.min(totalPages - 1, p + 1));
    else if (dx > SWIPE_THRESHOLD_PX) setPage((p) => Math.max(0, p - 1));
  };
  const pager = totalPages > 1 && (
    <div className="flex shrink-0 items-center justify-center gap-1" data-testid="call-share-strip-pager">
      <Button type="button" variant="outline" size="icon" aria-label="Previous people" className="h-10 w-10" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </Button>
      <span className="text-xs tabular-nums text-white/80">{safePage + 1}/{totalPages}</span>
      <Button type="button" variant="outline" size="icon" aria-label="Next people" className="h-10 w-10" disabled={safePage >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
  return (
    <div
      data-testid="call-share-strip"
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      // Phone: tiles share the width left after the pager (never wider than the screen); held sideways, the strip is a
      // narrow column beside the share so the share keeps the height (review round 1).
      className={cn('flex shrink-0 gap-2', phone
        ? 'h-24 w-full flex-row items-stretch landscape:h-full landscape:w-28 landscape:flex-col'
        : 'h-full w-44 flex-col items-stretch justify-center lg:w-56')}
    >
      {visible.map((t) => (
        <div key={t.identity} className={cn('min-h-0 min-w-0', phone ? 'flex-1' : 'aspect-video w-full shrink-0')}>
          <CallTileView tile={t} speakingLabel={ROOM_CALL_COPY.speaking} mutedLabel={ROOM_CALL_COPY.mutedMark} listening={buildTileListeningProps(t, listening, userId, authorNames, false, extras)} />
        </div>
      ))}
      {pager}
    </div>
  );
}

/** Wide screen, during a round: the two players stacked beside the share; the watcher's bell under them. */
function RoundSide({ players, listening, userId, authorNames, extras, ring }: {
  players: CallTile[];
  listening?: ListeningGameState;
  userId?: string | null;
  authorNames: Record<string, string>;
  extras: StageListeningExtras;
  ring: ReactNode;
}) {
  return (
    <section data-testid="call-share-round-side" aria-label="Pinned participants" className="flex h-full w-[min(42%,380px)] shrink-0 flex-col items-stretch justify-center gap-2">
      {players.map((t) => (
        <div key={t.identity} data-testid="meeting-pinned-tile" className="aspect-video min-h-0 w-full min-w-0 shrink">
          <CallTileView tile={t} speakingLabel={ROOM_CALL_COPY.speaking} mutedLabel={ROOM_CALL_COPY.mutedMark} listening={buildTileListeningProps(t, listening, userId, authorNames, false, extras)} />
        </div>
      ))}
      {ring && <div className="flex justify-center">{ring}</div>}
    </section>
  );
}

/** A viewer's stage while someone else shares, on a wide screen or a phone outside a round. */
export function ShareViewerStage({ call, share, phone, pinnedIds, listening, userId, authorNames = {}, extras, ring }: {
  call: UseCall;
  share: CallShare;
  phone: boolean;
  pinnedIds?: string[];
  listening?: ListeningGameState;
  userId?: string | null;
  authorNames?: Record<string, string>;
  extras: StageListeningExtras;
  /** The watcher's own bell during a round, placed by the caller. */
  ring: ReactNode;
}) {
  const [full, setFull] = useState(false);
  const ordered = useMemo(() => selfFirst(call.tiles), [call.tiles]);
  const pinned = useMemo(() => new Set(pinnedIds ?? []), [pinnedIds]);
  const players = ordered.filter((t) => pinned.has(t.identity));
  const inRound = Boolean(listening?.activeRound) && players.length > 0;
  const picture = (
    <div className="relative min-h-0 min-w-0 flex-1">
      <SharePicture share={share} className="rounded-lg" />
      {phone && (
        <Button type="button" size="icon" variant="outline" aria-label={ROOM_CALL_COPY.openShare} data-testid="call-share-open" className="absolute right-2 top-2 h-10 w-10" onClick={() => setFull(true)}>
          <Maximize2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
  return (
    <div data-testid="call-share-stage" className={cn('flex h-full w-full gap-2 overflow-hidden p-2 sm:gap-3 sm:p-3', phone ? 'flex-col landscape:flex-row' : 'flex-row')}>
      {inRound && !phone ? (
        <>
          {picture}
          <RoundSide players={players} listening={listening} userId={userId} authorNames={authorNames} extras={extras} ring={ring} />
        </>
      ) : phone ? (
        <>
          <PeopleStrip tiles={ordered} phone listening={listening} userId={userId} authorNames={authorNames} extras={extras} />
          {picture}
        </>
      ) : (
        <>
          {picture}
          <PeopleStrip tiles={ordered} phone={false} listening={listening} userId={userId} authorNames={authorNames} extras={extras} />
        </>
      )}
      {full && <ShareFullscreen share={share} onBack={() => setFull(false)} />}
    </div>
  );
}

/** A pill over the top of the stage, out of the layout, so nothing under it moves (the round's number, Submit). */
function TopOverlay({ children }: { children: ReactNode }) {
  return <div className="pointer-events-none absolute inset-x-0 top-1 z-20 flex justify-center px-2">{children}</div>;
}

/**
 * The stage while someone shares. The sharer keeps today's stage (`base`) plus a notice. A viewer on a phone during a
 * round keeps the round stage plus one line that opens the share; every other viewer gets the share stage.
 */
export function SharedStage({ call, listening, userId, authorNames = {}, pinnedParticipantIds, listeningExtras, base, ring }: {
  call: UseCall;
  listening?: ListeningGameState;
  userId?: string | null;
  authorNames?: Record<string, string>;
  pinnedParticipantIds?: string[];
  listeningExtras?: Omit<StageListeningExtras, 'participantIds'>;
  base: ReactNode;
  ring: ReactNode;
}) {
  const share = call.share;
  const phone = useSharePhoneLayout();
  const [open, setOpen] = useState(false);
  // A share opened full screen in one round does not cover the next round (review round 1).
  const roundId = listening?.activeRound ? (listening.activeRound as { id?: string }).id ?? 'on' : null;
  useEffect(() => setOpen(false), [roundId]);
  // One wrapper, the stage always its first child: a share starting or stopping adds or removes an overlay and never
  // remounts the stage, so the grid page and the videos stay (review round 7).
  if (!share || share.isLocal || (phone && listening?.activeRound)) {
    return (
      <div className="relative h-full w-full">
        {base}
        {share?.isLocal && <TopOverlay><SharerNotice call={call} /></TopOverlay>}
        {share && !share.isLocal && <TopOverlay><ShareLine share={share} onOpen={() => setOpen(true)} /></TopOverlay>}
        {share && !share.isLocal && open && <ShareFullscreen share={share} onBack={() => setOpen(false)} />}
      </div>
    );
  }
  const extras: StageListeningExtras = { ...listeningExtras, participantIds: call.tiles.map((t) => t.identity) };
  return (
    <ShareViewerStage call={call} share={share} phone={phone} pinnedIds={pinnedParticipantIds} listening={listening}
      userId={userId} authorNames={authorNames} extras={extras} ring={ring} />
  );
}
