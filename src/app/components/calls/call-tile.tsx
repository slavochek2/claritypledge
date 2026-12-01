/**
 * @file call-tile.tsx
 * @description One person's tile in a call: their video or avatar, name, speaking/muted marks,
 * and optional P1725 Listening Game overlays (card down, RoleCard up, pause band, ring button).
 */
import { useEffect, useRef, type RefObject } from 'react';
import { Bell } from 'lucide-react';
import type { VideoTrack } from 'livekit-client';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { CallTile } from '@/lib/calls/use-call';
import type { CardSide } from '@/app/data/call-listening-game';
import { RoleCard, getRoleCardSide, type RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

const TILE_TEXT = 'rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white';

export interface CallTileListeningProps {
  hasCard: boolean;
  cardSide: CardSide | null;
  paused: boolean;
  canTapCard: boolean;
  onTapCard?: () => void;
  canSelectAsPartner?: boolean;
  onSelectPartner?: () => void;
  showRingButton: boolean;
  isRinging: boolean;
  onRing?: () => void;
  compactPinned?: boolean;
}

interface CallTileViewProps {
  tile: CallTile;
  speakingLabel: string;
  mutedLabel: string;
  listening?: CallTileListeningProps;
}

function TileRingButton({ isRinging, onRing }: { name?: string; isRinging: boolean; onRing?: () => void }) {
  return (
    <button
      type="button"
      data-testid="tile-ring-button"
      aria-label={LISTENING_GAME_UI.ringBellAction}
      title={LISTENING_GAME_UI.ringBellAction}
      onClick={(e) => {
        e.stopPropagation();
        onRing?.();
      }}
      className={cn(
        'flex h-10 w-10 items-center justify-center rounded-full border text-white shadow transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
        isRinging
          ? 'border-blue-300 bg-blue-600 ring-2 ring-blue-300'
          : 'border-blue-400/80 bg-neutral-900/85 hover:bg-blue-950/90',
      )}
    >
      <Bell className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

function TileRingBadge() {
  return (
    <span
      data-testid="tile-ring-indicator"
      role="status"
      className="inline-flex items-center gap-1 rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white shadow"
    >
      <Bell className="h-3 w-3" aria-hidden="true" />
      {LISTENING_GAME_UI.ringingNotice}
    </span>
  );
}

function TileCardDown({
  canTap,
  hasRingButton,
  onTap,
}: {
  canTap: boolean;
  hasRingButton: boolean;
  onTap?: () => void;
}) {
  const pos = hasRingButton ? 'right-14' : 'right-2';
  const chips = (
    <>
      <span aria-hidden="true" className="h-3.5 w-2.5 rounded-[2px] bg-[#C2410C]" />
      <span aria-hidden="true" className="-ml-1.5 h-3.5 w-2.5 rounded-[2px] bg-[#1864AB]" />
    </>
  );
  if (canTap) {
    return (
      <button
        type="button"
        data-testid="tile-card-down"
        aria-label={LISTENING_GAME_UI.startRound}
        title={LISTENING_GAME_UI.startRound}
        onClick={(e) => {
          e.stopPropagation();
          onTap?.();
        }}
        className={cn(
          'absolute bottom-1.5 z-10 flex min-h-10 items-center gap-1.5 rounded-md border border-blue-400/80 bg-neutral-900/90 px-2.5 py-1 text-[11px] font-semibold text-white shadow hover:bg-blue-950/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white',
          pos,
        )}
      >
        {chips}
        <span>{LISTENING_GAME_UI.cardDownLabel}</span>
      </button>
    );
  }
  return (
    <div
      data-testid="tile-card-down"
      aria-label={LISTENING_GAME_UI.cardDownLabel}
      className={cn(
        'absolute bottom-2 z-10 flex items-center gap-1 rounded-md border border-white/25 bg-neutral-900/80 px-2 py-1 text-[11px] font-medium text-white/90 shadow',
        pos,
      )}
    >
      {chips}
    </div>
  );
}

function TileCardUp({
  side,
  paused,
  canTap,
  onTap,
}: {
  side: RoleCardSide;
  paused: boolean;
  canTap: boolean;
  onTap?: () => void;
}) {
  const card = (
    <RoleCard
      side={side}
      paused={paused}
      pausedLabel={LISTENING_GAME_UI.gamePausedBand}
      showPauseBand
      className="h-full w-full"
    />
  );
  return (
    <div className="pointer-events-none absolute inset-y-2 right-2 z-10 flex max-w-[36%] items-center justify-end">
      {canTap ? (
        <button
          type="button"
          data-testid="tile-role-card-button"
          aria-label={`${LISTENING_GAME_UI.flipCard} (${side.role})`}
          title={LISTENING_GAME_UI.tapToFlip}
          onClick={(e) => {
            e.stopPropagation();
            onTap?.();
          }}
          className="pointer-events-auto block h-full max-h-[15rem] aspect-[54/85] max-w-full rounded-xl text-left transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          {card}
        </button>
      ) : (
        <div data-testid="tile-role-card-view" className="h-full max-h-[15rem] aspect-[54/85] max-w-full">
          {card}
        </div>
      )}
    </div>
  );
}

function CompactPinnedTile({
  tile,
  videoRef,
  speakingLabel,
  mutedLabel,
  speakingRing,
  listening,
  sideSpec,
}: {
  tile: CallTile;
  videoRef: RefObject<HTMLVideoElement | null>;
  speakingLabel: string;
  mutedLabel: string;
  speakingRing: string;
  listening: CallTileListeningProps;
  sideSpec: RoleCardSide;
}) {
  const cardNode = (
    <RoleCard
      side={sideSpec}
      paused={listening.paused}
      pausedLabel={LISTENING_GAME_UI.gamePausedBand}
      showPauseBand
      compact
    />
  );
  return (
    <div
      data-testid="call-tile"
      data-participant-id={tile.identity}
      data-local={tile.isLocal ? 'true' : 'false'}
      data-speaking={tile.isSpeaking ? 'true' : 'false'}
      data-muted={tile.micMuted ? 'true' : 'false'}
      data-card-state={listening.cardSide ?? 'none'}
      data-ringing={listening.isRinging ? 'true' : 'false'}
      className={cn('relative flex w-full items-stretch gap-2 rounded-lg border border-white/15 bg-neutral-800 p-1.5', speakingRing)}
    >
      <div className="relative flex w-24 shrink-0 flex-col items-center justify-center overflow-hidden rounded-md bg-muted sm:w-28">
        {tile.video ? (
          // eslint-disable-next-line jsx-a11y/media-has-caption -- live call video: there is no caption source
          <video ref={videoRef} data-testid="call-video" autoPlay playsInline muted={tile.isLocal} className="h-full w-full object-cover" />
        ) : (
          <PersonAvatar person={{ name: tile.name, hasPledged: false }} size="md" />
        )}
        <span className={`absolute bottom-1 left-1 max-w-[calc(100%-0.5rem)] truncate ${TILE_TEXT}`}>{tile.name}</span>
        {tile.isSpeaking && <span className={`absolute right-1 top-1 ${TILE_TEXT}`}>{speakingLabel}</span>}
        {tile.micMuted && <span data-testid="call-tile-muted" className={`absolute left-1 top-1 ${TILE_TEXT}`}>{mutedLabel}</span>}
        {listening.isRinging && <div className="absolute inset-x-1 top-6 flex justify-center"><TileRingBadge /></div>}
      </div>
      <div className="relative flex min-w-0 flex-1 items-center">
        {listening.canTapCard ? (
          <button
            type="button"
            data-testid="tile-role-card-button"
            aria-label={`${LISTENING_GAME_UI.flipCard} (${sideSpec.role})`}
            onClick={listening.onTapCard}
            className="w-full rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            {cardNode}
          </button>
        ) : (
          <div className="w-full" data-testid="tile-role-card-view">{cardNode}</div>
        )}
      </div>
      {listening.showRingButton && (
        <div className="flex shrink-0 items-center">
          <TileRingButton name={tile.name} isRinging={listening.isRinging} onRing={listening.onRing} />
        </div>
      )}
    </div>
  );
}

function getSpeakingRingClass(isSpeaking: boolean, cardSide: CardSide | null | undefined): string {
  if (!isSpeaking) return '';
  return cardSide === 'listener'
    ? 'ring-[3px] ring-white ring-offset-2 ring-offset-sky-400'
    : 'ring-2 ring-blue-500';
}

function TileListeningOverlays({
  tile,
  listening,
  sideSpec,
}: {
  tile: CallTile;
  listening: CallTileListeningProps | undefined;
  sideSpec: RoleCardSide | null;
}) {
  if (!listening) return null;
  const cardUp = Boolean(listening.hasCard && listening.cardSide && sideSpec);
  const cardDown = Boolean(listening.hasCard && !listening.cardSide);
  return (
    <>
      {listening.isRinging && <div className="absolute left-2 top-8 z-10"><TileRingBadge /></div>}
      {cardDown && <TileCardDown canTap={Boolean(listening.canTapCard)} hasRingButton={Boolean(listening.showRingButton)} onTap={listening.onTapCard} />}
      {cardUp && sideSpec && <TileCardUp side={sideSpec} paused={Boolean(listening.paused)} canTap={Boolean(listening.canTapCard)} onTap={listening.onTapCard} />}
      {listening.showRingButton && (
        <div className={cn('absolute z-10', cardUp ? 'bottom-1.5 left-2' : 'bottom-1.5 right-2')}>
          <TileRingButton name={tile.name} isRinging={Boolean(listening.isRinging)} onRing={listening.onRing} />
        </div>
      )}
      {listening.canSelectAsPartner && (
        <button
          type="button"
          data-testid={`tile-select-partner-${tile.identity}`}
          aria-label={`Play listening round with ${tile.name}`}
          onClick={() => listening.onSelectPartner?.()}
          className="absolute inset-0 z-20 flex items-center justify-center bg-blue-600/25 transition-colors hover:bg-blue-600/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <span className="rounded-full bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow">Play with {tile.name}</span>
        </button>
      )}
    </>
  );
}

function resolveCardStateAttr(listening: CallTileListeningProps | undefined): string {
  if (!listening?.hasCard) return 'none';
  return listening.cardSide ?? 'down';
}

function TileMediaAndStatus({
  tile,
  videoRef,
  nameOffset,
  speakingLabel,
  mutedLabel,
}: {
  tile: CallTile;
  videoRef: RefObject<HTMLVideoElement | null>;
  nameOffset: string;
  speakingLabel: string;
  mutedLabel: string;
}) {
  return (
    <>
      {tile.video ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- live call video: there is no caption source
        <video ref={videoRef} data-testid="call-video" autoPlay playsInline muted={tile.isLocal} className="h-full w-full object-cover" />
      ) : (
        <PersonAvatar person={{ name: tile.name, hasPledged: false }} size="lg" />
      )}
      <span className={cn('absolute bottom-2 truncate', nameOffset, TILE_TEXT)}>{tile.name}</span>
      {tile.isSpeaking && <span className={`absolute right-2 top-1.5 ${TILE_TEXT}`}>{speakingLabel}</span>}
      {tile.micMuted && <span data-testid="call-tile-muted" className={`absolute left-2 top-1.5 ${TILE_TEXT}`}>{mutedLabel}</span>}
    </>
  );
}

export function CallTileView({ tile, speakingLabel, mutedLabel, listening }: CallTileViewProps) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    const track: VideoTrack | null = tile.video;
    if (!el || !track) return;
    track.attach(el);
    return () => { track.detach(el); };
  }, [tile.video]);

  const sideSpec = listening?.cardSide ? getRoleCardSide(listening.cardSide) : null;
  const cardUp = Boolean(listening?.hasCard && sideSpec);
  const speakingRing = getSpeakingRingClass(tile.isSpeaking, listening?.cardSide);

  if (listening?.compactPinned && cardUp && sideSpec) {
    return (
      <CompactPinnedTile
        tile={tile}
        videoRef={ref}
        speakingLabel={speakingLabel}
        mutedLabel={mutedLabel}
        speakingRing={speakingRing}
        listening={listening}
        sideSpec={sideSpec}
      />
    );
  }

  const nameOffset = cardUp && listening?.showRingButton ? 'left-14 max-w-[calc(100%-14rem)]' : 'left-2 max-w-[calc(100%-6.5rem)]';
  return (
    <div
      data-testid="call-tile"
      data-participant-id={tile.identity}
      data-local={tile.isLocal ? 'true' : 'false'}
      data-speaking={tile.isSpeaking ? 'true' : 'false'}
      data-muted={tile.micMuted ? 'true' : 'false'}
      data-card-state={resolveCardStateAttr(listening)}
      data-ringing={listening?.isRinging ? 'true' : 'false'}
      className={cn(
        'relative flex aspect-video min-h-[8rem] w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border bg-muted',
        speakingRing,
        listening?.canSelectAsPartner && 'cursor-pointer ring-2 ring-blue-400',
      )}
    >
      <TileMediaAndStatus tile={tile} videoRef={ref} nameOffset={nameOffset} speakingLabel={speakingLabel} mutedLabel={mutedLabel} />
      <TileListeningOverlays tile={tile} listening={listening} sideSpec={sideSpec} />
    </div>
  );
}
