/**
 * @file CallStage.tsx
 * @description P1711 D24: the middle of the call screen.
 * - Ringing, connecting, outcomes and refusals: the other person's avatar large, with the caller's own camera behind it
 *   while a video call rings.
 * - Direct, connected: the other person large (video, or the avatar with a speaking ring), the self-view small at the
 *   bottom right while the camera is on.
 * - Groups and events: the grid of tiles.
 * - An abnormal end: its message, with OK.
 */
import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CallTileView } from './call-tile';
import { StreamVideo, TrackVideo } from './CallVideo';
import type { ScreenModel } from './call-screen-model';
import { sliceMeetingRows } from './call-grid-layout';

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
        <p role="alert" data-testid="call-screen-message" className="max-w-sm text-base text-white">{model.message}</p>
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
      {self?.video && (
        <div data-testid="call-self-view" className="absolute bottom-3 right-3 aspect-[3/4] w-24 overflow-hidden rounded-xl border border-white/20 bg-black shadow-lg sm:w-36">
          <TrackVideo track={self.video} mirror />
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

const MOBILE_PAGE_SIZE = 4;
const DESKTOP_PAGE_SIZE = 9;
const SWIPE_THRESHOLD_PX = 40;

function splitPinnedTiles(tiles: CallTile[], pinnedIds?: string[]): { pinnedTiles: CallTile[]; gridTiles: CallTile[] } {
  const pinnedSet = new Set(pinnedIds ?? []);
  if (pinnedSet.size === 0) return { pinnedTiles: [], gridTiles: tiles };
  const byId = new Map(tiles.map((t) => [t.identity, t]));
  const pinnedTiles = (pinnedIds ?? []).map((id) => byId.get(id)).filter((t): t is CallTile => !!t);
  return { pinnedTiles, gridTiles: tiles.filter((t) => !pinnedSet.has(t.identity)) };
}

function GroupStage({
  call,
  pinnedParticipantIds,
  isDesktopOverride,
}: {
  call: UseCall;
  pinnedParticipantIds?: string[];
  isDesktopOverride?: boolean;
}) {
  const wideStage = useIsWideStage();
  const isDesktop = isDesktopOverride ?? wideStage;
  const [page, setPage] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const { pinnedTiles, gridTiles } = useMemo(
    () => splitPinnedTiles(call.tiles, pinnedParticipantIds),
    [call.tiles, pinnedParticipantIds],
  );
  const pageSize = isDesktop ? DESKTOP_PAGE_SIZE : MOBILE_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(gridTiles.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const visibleTiles = gridTiles.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const { rows, maxCols } = useMemo(() => sliceMeetingRows(visibleTiles, isDesktop), [visibleTiles, isDesktop]);
  const numRows = Math.max(1, rows.length);
  const tileWidthStyle = {
    width: `min(calc((100% - ${(maxCols - 1) * 12}px) / ${maxCols}), calc(((100dvh - 13rem) - ${(numRows - 1) * 12}px) / ${numRows} * 16 / 9))`,
  };
  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (touchStartX.current === null || totalPages <= 1) return;
    const dx = (e.changedTouches[0]?.clientX ?? touchStartX.current) - touchStartX.current;
    touchStartX.current = null;
    if (dx < -SWIPE_THRESHOLD_PX) setPage((p) => Math.min(totalPages - 1, p + 1));
    else if (dx > SWIPE_THRESHOLD_PX) setPage((p) => Math.max(0, p - 1));
  };

  return (
    <div className="flex h-full w-full flex-col gap-3 overflow-hidden p-3" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {pinnedTiles.length > 0 && (
        <section data-testid="meeting-pinned-pair" aria-label="Pinned participants" className={cn('grid gap-3', pinnedTiles.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1')}>
          {pinnedTiles.map((t) => (
            <div key={t.identity} data-testid="meeting-pinned-tile" className="min-h-[12rem] lg:min-h-[16rem]">
              <CallTileView tile={t} speakingLabel={ROOM_CALL_COPY.speaking} mutedLabel={ROOM_CALL_COPY.mutedMark} />
            </div>
          ))}
        </section>
      )}
      {visibleTiles.length > 0 && (
        <div data-testid="call-group-grid" data-rows={rows.map((r) => r.length).join(',')} className="flex w-full flex-1 flex-col items-center justify-center gap-3">
          {rows.map((row, rowIdx) => (
            <div key={rowIdx} className="flex w-full justify-center gap-3">
              {row.map((t) => (
                <div key={t.identity} style={tileWidthStyle} className="min-w-0 shrink-0">
                  <CallTileView tile={t} speakingLabel={ROOM_CALL_COPY.speaking} mutedLabel={ROOM_CALL_COPY.mutedMark} />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {totalPages > 1 && (
        <nav data-testid="meeting-pagination" aria-label="Participant pages" className="mt-auto flex items-center justify-center gap-3 pt-2">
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
      )}
    </div>
  );
}

export function CallStage({
  model,
  call,
  preview,
  onOk,
  pinnedParticipantIds,
  isDesktopOverride,
}: {
  model: ScreenModel;
  call: UseCall;
  preview: MediaStream | null;
  onOk: () => void;
  pinnedParticipantIds?: string[];
  isDesktopOverride?: boolean;
}) {
  if (model.mode === 'direct') return <DirectStage model={model} call={call} />;
  if (model.mode === 'group') {
    return <GroupStage call={call} pinnedParticipantIds={pinnedParticipantIds} isDesktopOverride={isDesktopOverride} />;
  }
  return (
    <div className="relative flex h-full w-full items-center justify-center">
      {preview && model.mode === 'ringing' && (
        <div className="absolute inset-0 opacity-60">
          <StreamVideo stream={preview} />
        </div>
      )}
      <div className="relative flex flex-col items-center gap-6">
        <Portrait model={model} />
        {model.mode === 'ended' && (
          <Button data-testid="call-screen-ok" className="min-h-11 min-w-24" onClick={onOk}>{ROOM_CALL_COPY.dismiss}</Button>
        )}
      </div>
    </div>
  );
}
