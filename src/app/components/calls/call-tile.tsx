/**
 * @file call-tile.tsx
 * @description One person's tile in a call: their video or avatar, name, speaking/muted marks,
 * and P1725 (2026-12-02 redesign) 2-state Listening Game card overlays:
 * - Opted out / undecided: nothing (no card, no label, no dimming, no mark).
 * - Opted in, idle: small muted neutral-gray card at right edge with matte-black `II` strap DOWN
 *   (drag UP or tap to open local Speaker draft).
 * - Local Speaker draft / pending Speaker / active pair: full `RoleCard` with `II` strap parked UP
 *   (drag DOWN or tap strap to end/cancel when allowed; Cancel pill on drafting/pending Speaker card).
 * - Incoming request on Listener's own tile: gray card pulses with direct Accept (lifts strap ↑)
 *   and Decline controls on > 480px, or single >= 44px Respond target on <= 480px.
 * - Ring indicator badge on presser's tile when rung (Ring button itself lives in CallBar).
 */
import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';
import { ArrowUp, Bell, Check, X } from 'lucide-react';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { CallTile } from '@/lib/calls/use-call';
import type { CardSide } from '@/app/data/call-listening-game';
import { CardStrapBar, getRoleCardSide, RoleCard, type RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

const TILE_TEXT = 'rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white';

export interface CallTileListeningProps {
  hasCard: boolean;
  cardSide: CardSide | null;
  /** True when the wearer can slide their own idle card strap UP to start a Speaker draft. */
  canSlideUp: boolean;
  onSlideUp?: () => void;
  /** True when the wearer can slide their active card strap DOWN to end/cancel. */
  canSlideDown: boolean;
  onSlideDown?: () => void;
  /** Compact Cancel button shown directly on Speaker's card while drafting or pending. */
  showCardCancel?: boolean;
  onCardCancel?: () => void;
  /** Valid opted-in partner target while local Speaker is drafting (non-opted-in tiles untouched). */
  canSelectAsPartner?: boolean;
  isSelectedPartner?: boolean;
  onSelectPartner?: () => void;
  /** Incoming pending request on Listener's own tile (never auto-expanded to blue). */
  incomingRequest?: {
    speakerName: string;
    busy: boolean;
    onAccept: () => void;
    onDecline: () => void;
    onOpenRespond: () => void;
  } | null;
  /** Presser's tile highlights briefly when Ring is pressed from CallBar. */
  isRinging?: boolean;
  compactPinned?: boolean;
}

interface CallTileViewProps {
  tile: CallTile;
  speakingLabel: string;
  mutedLabel: string;
  listening?: CallTileListeningProps;
}

function TileRingBadge() {
  return (
    <span
      data-testid="tile-ringing-badge"
      className="absolute top-2 left-2 z-20 inline-flex items-center gap-1 rounded-full bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white shadow-lg ring-2 ring-white"
    >
      <Bell className="h-3.5 w-3.5" aria-hidden="true" />
      {LISTENING_GAME_UI.ringingNotice}
    </span>
  );
}

/** Idle opted-in card: muted neutral-gray miniature card with black `II` strap DOWN across middle/lower band. */
function TileCardIdle({
  canSlideUp,
  onSlideUp,
}: {
  canSlideUp: boolean;
  onSlideUp?: () => void;
}) {
  const startY = useRef<number | null>(null);
  const dragged = useRef(false);

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (!canSlideUp) return;
    e.stopPropagation();
    startY.current = e.clientY;
    dragged.current = false;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!canSlideUp || startY.current === null || dragged.current) return;
    if (e.clientY - startY.current <= -18) {
      dragged.current = true;
      startY.current = null;
      onSlideUp?.();
    }
  };
  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    startY.current = null;
    e.stopPropagation();
  };

  const inner = (
    <span className="relative flex aspect-[54/85] w-11 flex-col items-center justify-between overflow-hidden rounded-lg border border-white/25 bg-neutral-400/85 p-1 shadow-md sm:w-12">
      <span aria-hidden="true" className="mt-1 h-1 w-6 rounded-full bg-neutral-700/35" />
      <CardStrapBar className="h-4 rounded-[2px]" testId="tile-card-idle-strap" />
      <span aria-hidden="true" className="mb-1 h-1 w-5 rounded-full bg-neutral-700/25" />
    </span>
  );

  if (canSlideUp) {
    return (
      <button
        type="button"
        data-testid="tile-card-down"
        aria-label={LISTENING_GAME_UI.cardIdleLabel}
        title={LISTENING_GAME_UI.slideStrapUp}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onClick={(e) => {
          e.stopPropagation();
          if (dragged.current) {
            dragged.current = false;
            return;
          }
          onSlideUp?.();
        }}
        className="group absolute right-2 bottom-2 z-10 flex min-h-11 min-w-11 cursor-grab items-center justify-center rounded-lg transition-transform hover:scale-105 active:scale-95 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white touch-none"
      >
        {inner}
      </button>
    );
  }

  return (
    <div
      data-testid="tile-card-down"
      aria-label={LISTENING_GAME_UI.cardIdleLabel}
      className="pointer-events-none absolute right-2 bottom-2 z-10"
    >
      {inner}
    </div>
  );
}

/** Pending request on Listener's own tile: gray card pulses with direct Accept/Decline (> 480px) or Respond (<= 480px). */
function TileCardIncoming({
  incoming,
}: {
  incoming: NonNullable<CallTileListeningProps['incomingRequest']>;
}) {
  return (
    <div
      data-testid="tile-card-incoming"
      className="absolute right-2 bottom-2 z-20 flex flex-col items-end gap-1.5"
    >
      <div className="flex flex-col items-center gap-1.5 rounded-xl border-2 border-blue-400 bg-neutral-900/95 p-2 text-white shadow-xl ring-2 ring-blue-500/40">
        <div className="flex items-center gap-1.5">
          <span className="relative flex aspect-[54/85] w-8 flex-col justify-center overflow-hidden rounded border border-white/30 bg-neutral-400/85">
            <CardStrapBar className="h-3" />
          </span>
          <span className="max-w-[9rem] text-[11px] font-semibold leading-tight text-white">
            {incoming.speakerName} asks you to listen
          </span>
        </div>
        {/* Desktop (> 480px): direct Accept (lift strap) & Decline on the card */}
        <div className="hidden min-[481px]:flex w-full gap-1.5">
          <button
            type="button"
            data-testid="tile-accept-round"
            disabled={incoming.busy}
            onClick={(e) => {
              e.stopPropagation();
              incoming.onAccept();
            }}
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-1 rounded-md bg-blue-600 px-2.5 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
          >
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
            {LISTENING_GAME_UI.accept}
          </button>
          <button
            type="button"
            data-testid="tile-decline-round"
            disabled={incoming.busy}
            onClick={(e) => {
              e.stopPropagation();
              incoming.onDecline();
            }}
            className="inline-flex min-h-10 items-center justify-center rounded-md px-2.5 text-xs font-medium text-white/85 hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
          >
            {LISTENING_GAME_UI.decline}
          </button>
        </div>
        {/* Narrow mobile (<= 480px): single >= 44px tap target synced with auto-opened bottom drawer */}
        <button
          type="button"
          data-testid="tile-respond-mobile"
          disabled={incoming.busy}
          onClick={(e) => {
            e.stopPropagation();
            incoming.onOpenRespond();
          }}
          className="inline-flex min-h-11 w-full items-center justify-center gap-1 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white min-[481px]:hidden"
        >
          <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          {LISTENING_GAME_UI.respond}
        </button>
      </div>
    </div>
  );
}

function TileCardActive({
  side,
  canSlideDown,
  onSlideDown,
  showCardCancel,
  onCardCancel,
}: {
  side: RoleCardSide;
  canSlideDown: boolean;
  onSlideDown?: () => void;
  showCardCancel?: boolean;
  onCardCancel?: () => void;
}) {
  return (
    <>
      {showCardCancel && onCardCancel && (
        <button
          type="button"
          data-testid="tile-card-cancel"
          onClick={(e) => {
            e.stopPropagation();
            onCardCancel();
          }}
          className="absolute top-2 left-2 z-20 inline-flex min-h-9 items-center justify-center gap-1 rounded-full bg-neutral-950/90 px-3 text-xs font-semibold text-white shadow-md ring-1 ring-white/20 hover:bg-neutral-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
          {LISTENING_GAME_UI.cancel}
        </button>
      )}
      <div className="pointer-events-none absolute inset-y-2 right-2 z-10 flex max-w-[38%] flex-col items-end justify-center gap-1">
        <div
          data-testid="tile-role-card-view"
          className="pointer-events-auto relative h-full max-h-[15rem] aspect-[54/85] max-w-full"
        >
          <RoleCard
            side={side}
            showStrap
            onStrapDown={canSlideDown ? onSlideDown : undefined}
            strapLabel={LISTENING_GAME_UI.slideStrapDown}
            className="h-full w-full"
          />
        </div>
      </div>
    </>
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
  return (
    <div
      data-testid="call-tile"
      data-identity={tile.identity}
      data-participant-id={tile.identity}
      data-local={tile.isLocal ? 'true' : undefined}
      data-speaking={tile.isSpeaking ? 'true' : undefined}
      data-muted={tile.micMuted ? 'true' : undefined}
      data-ringing={listening.isRinging ? 'true' : undefined}
      data-card-state={listening.cardSide ?? 'none'}
      className={cn(
        'relative flex h-full w-full items-stretch gap-1.5 overflow-hidden rounded-xl bg-muted/20 p-1.5 transition-shadow',
        speakingRing,
      )}
    >
      {listening.isRinging && <TileRingBadge />}
      <div className="relative min-w-0 flex-1 overflow-hidden rounded-lg bg-muted/30">
        <div className="flex h-full w-full items-center justify-center">
          {tile.video ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption -- live call video: there is no caption source
            <video ref={videoRef} data-testid="call-video" autoPlay playsInline muted={tile.isLocal} className="h-full w-full object-cover" />
          ) : (
            <PersonAvatar person={{ name: tile.name, hasPledged: false }} size="md" />
          )}
        </div>
        <span className={`absolute bottom-1 left-1 max-w-[calc(100%-0.5rem)] truncate ${TILE_TEXT}`}>{tile.name}</span>
        {tile.isSpeaking && <span className={`absolute right-1 top-1 ${TILE_TEXT}`}>{speakingLabel}</span>}
        {tile.micMuted && <span data-testid="call-tile-muted" className={`absolute left-1 top-1 ${TILE_TEXT}`}>{mutedLabel}</span>}
      </div>
      <div className="flex w-[44%] max-w-[9.5rem] shrink-0 items-center">
        <RoleCard
          side={sideSpec}
          showStrap
          compact
          onStrapDown={listening.canSlideDown ? listening.onSlideDown : undefined}
          strapLabel={LISTENING_GAME_UI.slideStrapDown}
        />
      </div>
    </div>
  );
}

function getSpeakingRingClass(isSpeaking: boolean, cardSide: CardSide | null | undefined): string {
  if (!isSpeaking) return '';
  if (cardSide === 'listener') return 'ring-2 ring-white ring-offset-2 ring-offset-blue-600';
  return 'ring-2 ring-blue-500';
}

function TileListeningOverlays({
  listening,
  sideSpec,
}: {
  listening: CallTileListeningProps;
  sideSpec: RoleCardSide | null;
}) {
  return (
    <>
      {listening.isRinging && <TileRingBadge />}
      {listening.hasCard && !sideSpec && listening.incomingRequest && (
        <TileCardIncoming incoming={listening.incomingRequest} />
      )}
      {listening.hasCard && !sideSpec && !listening.incomingRequest && (
        <TileCardIdle canSlideUp={listening.canSlideUp} onSlideUp={listening.onSlideUp} />
      )}
      {listening.hasCard && sideSpec && (
        <TileCardActive
          side={sideSpec}
          canSlideDown={listening.canSlideDown}
          onSlideDown={listening.onSlideDown}
          showCardCancel={listening.showCardCancel}
          onCardCancel={listening.onCardCancel}
        />
      )}
      {listening.canSelectAsPartner && (
        <span
          data-testid="tile-select-partner-badge"
          className={cn(
            'pointer-events-none absolute top-2 left-2 z-20 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-white shadow',
            listening.isSelectedPartner ? 'bg-blue-600 ring-2 ring-white' : 'bg-blue-600/90',
          )}
        >
          {listening.isSelectedPartner && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          {listening.isSelectedPartner ? LISTENING_GAME_UI.selectedPartner : LISTENING_GAME_UI.selectToListen}
        </span>
      )}
    </>
  );
}

function resolveCardStateAttr(listening: CallTileListeningProps | undefined): string {
  if (!listening?.hasCard) return 'none';
  if (listening.cardSide) return listening.cardSide;
  if (listening.incomingRequest) return 'incoming';
  return 'down';
}

function TileMediaAndStatus({
  tile,
  videoRef,
  speakingLabel,
  mutedLabel,
}: {
  tile: CallTile;
  videoRef: RefObject<HTMLVideoElement | null>;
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
      <span className={`absolute bottom-2 left-2 max-w-[calc(100%-5rem)] truncate ${TILE_TEXT}`}>{tile.name}</span>
      {tile.isSpeaking && <span className={`absolute right-2 top-2 ${TILE_TEXT}`}>{speakingLabel}</span>}
      {tile.micMuted && <span data-testid="call-tile-muted" className={`absolute left-2 top-2 ${TILE_TEXT}`}>{mutedLabel}</span>}
    </>
  );
}
function buildTileDataAttrs(tile: CallTile, listening: CallTileListeningProps | undefined) {
  return {
    'data-testid': 'call-tile',
    'data-identity': tile.identity,
    'data-participant-id': tile.identity,
    'data-local': tile.isLocal ? 'true' : undefined,
    'data-speaking': tile.isSpeaking ? 'true' : undefined,
    'data-muted': tile.micMuted ? 'true' : undefined,
    'data-ringing': listening?.isRinging ? 'true' : undefined,
    'data-card-state': resolveCardStateAttr(listening),
  };
}

function resolvePartnerRing(listening: CallTileListeningProps | undefined): string {
  if (!listening?.canSelectAsPartner) return '';
  return listening.isSelectedPartner
    ? 'ring-3 ring-blue-500 ring-offset-2 ring-offset-neutral-900'
    : 'ring-2 ring-blue-400/90 hover:ring-blue-400';
}

export function CallTileView({ tile, speakingLabel, mutedLabel, listening }: CallTileViewProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const sideSpec = listening?.hasCard && listening.cardSide ? getRoleCardSide(listening.cardSide) : null;
  const isCompactPinned = Boolean(listening?.compactPinned && sideSpec);
  useEffect(() => {
    const el = ref.current;
    const track = tile.video;
    if (!el || !track) return;
    track.attach(el);
    return () => { track.detach(el); };
  }, [tile.video, isCompactPinned]);

  const speakingRing = getSpeakingRingClass(tile.isSpeaking, listening?.cardSide);

  if (isCompactPinned && listening && sideSpec) {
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
  const partnerInteractive = Boolean(listening?.canSelectAsPartner && listening.onSelectPartner);
  const rootClass = cn(
    'relative flex h-full w-full items-center justify-center overflow-hidden rounded-xl bg-muted/30 transition-shadow',
    speakingRing,
    resolvePartnerRing(listening),
  );
  const dataAttrs = buildTileDataAttrs(tile, listening);
  const body = (
    <>
      <TileMediaAndStatus tile={tile} videoRef={ref} speakingLabel={speakingLabel} mutedLabel={mutedLabel} />
      {listening && <TileListeningOverlays listening={listening} sideSpec={sideSpec} />}
    </>
  );

  if (partnerInteractive) {
    return (
      <div
        role="button"
        tabIndex={0}
        {...dataAttrs}
        data-partner-selectable="true"
        data-partner-selected={listening?.isSelectedPartner ? 'true' : undefined}
        aria-label={`${LISTENING_GAME_UI.selectToListen}: ${tile.name}`}
        onClick={() => listening?.onSelectPartner?.()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            listening?.onSelectPartner?.();
          }
        }}
        className={cn(rootClass, 'cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white')}
      >
        {body}
      </div>
    );
  }

  return <div {...dataAttrs} className={rootClass}>{body}</div>;
}
