/**
 * @file CallStage.tsx
 * @description P1711 D24 + P1746 + P1725 (2026-12-02 redesign): the middle of the call screen.
 * Container-measured zero-scroll group/event stage (`h-full w-full overflow-hidden`).
 */
import { RecordingUploadCard } from './RecordingUploadNotice';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Bell, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import { useSwipePager } from './use-swipe-pager';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CallTileView } from './call-tile';
import { StreamVideo, TrackVideo } from './CallVideo';
import { CornerBars } from './ConnectionBars';
import type { ScreenModel } from './call-screen-model';
import { sliceMeetingRows } from './call-grid-layout';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { buildTileListeningProps, computeGroupStageLayout, type StageListeningExtras } from './call-stage-listening';
import { SharedStage } from './CallShareStage';

function Portrait({ model, tile }: { model: ScreenModel; tile?: CallTile }) {
  const other = model.chat?.kind === 'dm' ? model.chat.other : null;
  return (
    <div className="flex flex-col items-center gap-4 px-6 text-center">
      <span className={cn('rounded-full', tile?.isSpeaking && 'ring-4 ring-blue-500 ring-offset-4 ring-offset-neutral-900')}>
        <PersonAvatar
          person={{ name: model.name, avatarUrl: other?.avatarUrl ?? null, avatarColor: other?.avatarColor ?? undefined, hasPledged: false }}
          size="lg"
          className="!h-28 !w-28 !text-4xl"
        />
      </span>
      {model.message && (
        // P1805 review: only the alert part is announced; a countdown sits beside it as a timer, which is not read out on
        // every tick (an assertive region re-announced each second for up to 15 minutes).
        <p data-testid="call-screen-message" className="max-w-sm text-base text-white">
          <span role="alert">{model.message}</span>
          {model.messageTimer && <> <span role="timer" data-testid="call-screen-timer" className="tabular-nums">{model.messageTimer}</span></>}
        </p>
      )}
    </div>
  );
}

function DirectStage({ model, call }: { model: ScreenModel; call: UseCall }) {
  const remote = call.tiles.find((t) => !t.isLocal);
  const self = call.tiles.find((t) => t.isLocal);
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      {remote?.video ? (
        <div className="absolute inset-0" data-testid="call-remote">
          <TrackVideo track={remote.video} className="object-contain" />
        </div>
      ) : (
        <Portrait model={model} tile={remote} />
      )}
      {remote && <CornerBars quality={remote.quality} name={remote.name} />}
      {self?.video && (
        <div data-testid="call-self-view" className="absolute bottom-3 right-3 aspect-[3/4] w-24 overflow-hidden rounded-xl border border-white/20 bg-black shadow-lg sm:w-36">
          <TrackVideo track={self.video} mirror />
          <CornerBars quality={self.quality} name={self.name} />
        </div>
      )}
    </div>
  );
}

function useIsWideStage(): boolean {
  const [wide, setWide] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 640 : true));
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 640px)');
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);
  return wide;
}

function useContainerSize(ref: React.RefObject<HTMLDivElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', update);
      return () => window.removeEventListener('resize', update);
    }
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

const MOBILE_PAGE_SIZE = 4;
const DESKTOP_PAGE_SIZE = 9;
// Review round 34: the observer's bell under the pair (min-h-10) and the stage gap above it, kept out of the tiles.
const COMPACT_RING_RESERVE_PX = 46;
const COMPACT_RING_SHORT_STAGE_PX = 200;
// Review round 35: beside the pair the bell (about 120px wide, 8px from the edge) needs this much on each side,
// mirrored because the tiles stay centred.
const COMPACT_RING_SIDE_PX = 132;

/** Your own tile always comes first (UAT round 2), in the grid and in the pinned pair. */
function selfFirst(tiles: CallTile[]): CallTile[] {
  const self = tiles.find((t) => t.isLocal);
  return self ? [self, ...tiles.filter((t) => t !== self)] : tiles;
}

function splitPinnedTiles(tiles: CallTile[], pinnedIds?: string[]): { pinnedTiles: CallTile[]; gridTiles: CallTile[] } {
  const ordered = selfFirst(tiles);
  const pinnedSet = new Set(pinnedIds ?? []);
  if (pinnedSet.size === 0) return { pinnedTiles: [], gridTiles: ordered };
  const pinnedTiles = ordered.filter((t) => pinnedSet.has(t.identity));
  return { pinnedTiles, gridTiles: ordered.filter((t) => !pinnedSet.has(t.identity)) };
}

function PinnedPairBand({
  pinnedTiles, compactPinned, fitShort, isDesktop, pinnedDim, listening, userId, authorNames, extras,
}: {
  extras?: StageListeningExtras;
  pinnedTiles: CallTile[];
  compactPinned: boolean;
  /** Compact tiles on a short stage: sized to fit side by side instead of full width. */
  fitShort: boolean;
  isDesktop: boolean;
  pinnedDim: { width: number; height: number } | null;
  listening?: ListeningGameState;
  userId?: string | null;
  authorNames: Record<string, string>;
}) {
  if (pinnedTiles.length === 0) return null;
  return (
    <section
      data-testid="meeting-pinned-pair"
      aria-label="Pinned participants"
      className={cn(
        'flex shrink-0 items-center justify-center',
        fitShort ? 'flex-row gap-1.5' : compactPinned ? 'grid w-full grid-cols-1 gap-1.5 [@media(max-height:500px)]:grid-cols-2' : isDesktop ? 'flex-row gap-3' : 'flex-col gap-2',
      )}
    >
      {pinnedTiles.map((t) => (
        <div
          key={t.identity}
          data-testid="meeting-pinned-tile"
          style={compactPinned && !fitShort ? { width: '100%' } : pinnedDim ? { width: `${pinnedDim.width}px`, height: `${pinnedDim.height}px` } : undefined}
          className="min-w-0 shrink-0"
        >
          <CallTileView
            tile={t}
            speakingLabel={ROOM_CALL_COPY.speaking}
            mutedLabel={ROOM_CALL_COPY.mutedMark}
            listening={buildTileListeningProps(t, listening, userId, authorNames, compactPinned && !fitShort, extras)}
          />
        </div>
      ))}
    </section>
  );
}

/**
 * The phone drawer's compact stage shows only the pair, so an observer's own tile (and its bell) is out of sight:
 * the bell moves under the pair as one small button.
 */
function compactRingOf(tiles: CallTile[], listening: ListeningGameState | undefined, userId: string | null | undefined, authorNames: Record<string, string>, extras: StageListeningExtras) {
  const self = tiles.find((t) => t.identity === userId);
  return self ? buildTileListeningProps(self, listening, userId, authorNames, false, extras)?.ringAction ?? null : null;
}

function CompactRingButton({ ring, beside }: { ring: ReturnType<typeof compactRingOf>; beside: boolean }) {
  if (!ring) return null;
  return (
    <button
      type="button"
      data-testid="compact-ring"
      disabled={ring.busy}
      onClick={ring.onRing}
      className={cn(
        'inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-blue-400 bg-neutral-900/80 px-3 text-xs font-semibold text-white shadow-md hover:bg-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50',
        beside && 'absolute bottom-2 right-2',
      )}
    >
      <Bell className="h-4 w-4" aria-hidden="true" />
      {LISTENING_GAME_UI.ringBellAction}
    </button>
  );
}

function GridPagination({
  safePage, totalPages, setPage,
}: {
  safePage: number;
  totalPages: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
}) {
  return (
    <nav data-testid="meeting-pagination" aria-label="Participant pages" className="flex shrink-0 items-center justify-center gap-3 pt-1">
      <Button type="button" variant="outline" size="sm" className="min-h-10 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))} data-testid="meeting-page-prev">
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        Previous
      </Button>
      <span data-testid="meeting-page-indicator" className="text-xs font-medium tabular-nums text-white/80">
        Page {safePage + 1} of {totalPages}
      </span>
      <Button type="button" variant="outline" size="sm" className="min-h-10 border-white/25 bg-white/10 text-white hover:bg-white/20 hover:text-white" disabled={safePage >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))} data-testid="meeting-page-next">
        Next
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    </nav>
  );
}

/** P1793: the line for the person who stays in a one-on-one on the meeting room stage (the game on): the other left or
 *  dropped. The stage without the game shows it under the other person's picture instead (Portrait). */
function StageNotice({ message }: { message: string }) {
  return (
    <p role="status" data-testid="call-screen-message" className="pointer-events-none absolute inset-x-0 top-3 z-10 mx-auto w-fit max-w-[90%] rounded-lg bg-black/70 px-3 py-2 text-center text-sm text-white sm:max-w-sm">
      {message}
    </p>
  );
}

function GroupStage({
  call, pinnedParticipantIds, isDesktopOverride, listening, userId, authorNames = {}, compactStage = false, listeningExtras, notice,
}: {
  listeningExtras?: Omit<StageListeningExtras, 'participantIds'>;
  notice?: string | null;
  call: UseCall;
  pinnedParticipantIds?: string[];
  isDesktopOverride?: boolean;
  listening?: ListeningGameState;
  userId?: string | null;
  authorNames?: Record<string, string>;
  compactStage?: boolean;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const stageSize = useContainerSize(stageRef);
  const wideStage = useIsWideStage();
  const isDesktop = isDesktopOverride ?? wideStage;
  const [page, setPage] = useState(0);
  const { pinnedTiles, gridTiles } = useMemo(() => splitPinnedTiles(call.tiles, pinnedParticipantIds), [call.tiles, pinnedParticipantIds]);
  const pageSize = isDesktop ? DESKTOP_PAGE_SIZE : MOBILE_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(gridTiles.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  useEffect(() => { if (page !== safePage) setPage(safePage); }, [page, safePage]);

  const visibleTiles = useMemo(
    () => (compactStage ? [] : gridTiles.slice(safePage * pageSize, (safePage + 1) * pageSize)),
    [compactStage, gridTiles, safePage, pageSize],
  );
  const { rows, maxCols } = useMemo(() => sliceMeetingRows(visibleTiles, isDesktop), [visibleTiles, isDesktop]);
  const compactPinned = !isDesktop && Boolean(listening?.activeRound) && compactStage;
  const participantIds = useMemo(() => call.tiles.map((t) => t.identity), [call.tiles]);
  const stageExtras: StageListeningExtras = { ...listeningExtras, participantIds };
  const compactRing = compactStage ? compactRingOf(gridTiles, listening, userId, authorNames, stageExtras) : null;
  // Review round 34: a stage too short to stack the bell under the pair (a phone on its side) puts it in the corner.
  // Review round 36: a short stage (under 200px) fits the pair side by side and puts the bell beside it.
  const shortStage = stageSize.height > 0 && stageSize.height < COMPACT_RING_SHORT_STAGE_PX;
  const ringBeside = Boolean(compactRing) && shortStage;
  const fitShortPair = compactPinned && shortStage;
  const { pinnedDim, gridDim } = computeGroupStageLayout({
    reserveH: compactRing && !ringBeside ? COMPACT_RING_RESERVE_PX : 0,
    reserveSideW: ringBeside ? COMPACT_RING_SIDE_PX : 0,
    pairSideBySide: fitShortPair,
    stageW: stageSize.width,
    stageH: stageSize.height,
    isDesktop,
    compactStage,
    pinnedCount: pinnedTiles.length,
    visibleCount: visibleTiles.length,
    maxCols,
    numRows: Math.max(1, rows.length),
    totalPages,
  });

  const { onTouchStart, onTouchEnd } = useSwipePager(totalPages, setPage);

  return (
    <div
      ref={stageRef}
      data-testid="call-stage-viewport"
      className={cn('relative flex h-full w-full flex-col items-center justify-center overflow-hidden', compactStage ? 'gap-1.5 p-2' : 'gap-2 p-2 sm:gap-3 sm:p-4')}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {notice && <StageNotice message={notice} />}
      <PinnedPairBand pinnedTiles={pinnedTiles} compactPinned={compactPinned} fitShort={fitShortPair} isDesktop={isDesktop} pinnedDim={pinnedDim} listening={listening} userId={userId} authorNames={authorNames} extras={stageExtras} />
      <CompactRingButton ring={compactRing} beside={ringBeside} />
      {visibleTiles.length > 0 && (
        <div data-testid="call-group-grid" data-rows={rows.map((r) => r.length).join(',')} className="flex w-full shrink-0 flex-col items-center justify-center gap-2 sm:gap-3">
          {rows.map((row, rowIdx) => (
            <div key={rowIdx} className="flex w-full justify-center gap-2 sm:gap-3">
              {row.map((t) => (
                <div key={t.identity} style={gridDim ? { width: `${gridDim.width}px`, height: `${gridDim.height}px` } : undefined} className="min-w-0 shrink-0">
                  <CallTileView tile={t} speakingLabel={ROOM_CALL_COPY.speaking} mutedLabel={ROOM_CALL_COPY.mutedMark} listening={buildTileListeningProps(t, listening, userId, authorNames, false, stageExtras)} />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {!compactStage && totalPages > 1 && <GridPagination safePage={safePage} totalPages={totalPages} setPage={setPage} />}
    </div>
  );
}

/** P1780: the watcher's own bell during a round, for the share stage; null when it has none or is a player. */
function shareRing(props: Parameters<typeof CallStage>[0]): ReactNode {
  const { call, listening, userId, authorNames = {}, pinnedParticipantIds, listeningExtras } = props;
  const self = call.tiles.find((t) => t.identity === userId);
  if (!self || (pinnedParticipantIds ?? []).includes(self.identity)) return null;
  const ring = compactRingOf([self], listening, userId, authorNames, { ...listeningExtras, participantIds: call.tiles.map((t) => t.identity) });
  return ring ? <CompactRingButton ring={ring} beside={false} /> : null;
}

export function CallStage(props: {
  model: ScreenModel;
  call: UseCall;
  preview: MediaStream | null;
  onOk: () => void;
  pinnedParticipantIds?: string[];
  isDesktopOverride?: boolean;
  listening?: ListeningGameState;
  userId?: string | null;
  authorNames?: Record<string, string>;
  compactStage?: boolean;
  listeningExtras?: Omit<StageListeningExtras, 'participantIds'>;
  /** P1777 D3: the actions under "You left" (mode `left`). */
  afterLeave?: ReactNode;
  /** P1809: a guest's offer under the end message (mode `ended`). */
  afterEnd?: ReactNode;
}) {
  const { model, call, preview, onOk } = props;
  // P1776 (D4): a one-on-one call with the game on is the meeting room stage from the start; without it, today's layout.
  if (model.mode === 'direct' && !props.listening?.enabled) {
    // Always through SharedStage, so a share starting or stopping keeps the stage mounted (review round 7).
    return <SharedStage {...props} base={<DirectStage model={model} call={call} />} ring={shareRing(props)} />;
  }
  if (model.mode === 'direct' || model.mode === 'group') {
    return <SharedStage {...props} base={<GroupStage {...props} notice={model.message} />} ring={shareRing(props)} />;
  }
  return (
    <div className="relative flex h-full w-full justify-center overflow-y-auto">
      {preview && model.mode === 'ringing' && (
        <div className="absolute inset-0 opacity-60"><StreamVideo stream={preview} /></div>
      )}
      {/* my-auto, not items-center: in a low window the column scrolls from its top instead of being cut. */}
      <div className="relative my-auto flex w-full flex-col items-center gap-6 py-2">
        <Portrait model={model} />
        {model.mode === 'ended' && (
          <Button data-testid="call-screen-ok" className="min-h-11 min-w-24" onClick={onOk}>{ROOM_CALL_COPY.dismiss}</Button>
        )}
        {model.mode === 'ended' && props.afterEnd}
        {model.mode === 'left' && props.afterLeave}
        {/* Also while ringing the next person: the page's own bar is under this screen. Draws nothing with nothing to upload. */}
        <RecordingUploadCard />
      </div>
    </div>
  );
}
