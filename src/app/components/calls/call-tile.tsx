/**
 * @file call-tile.tsx
 * @description One person's tile in a call: their video or avatar, name, speaking/muted marks,
 * and the P1725 Listening Game overlays (UAT round 2: the room acts on the stage):
 * - Opted out / undecided: nothing, except `Review principle` on the person's OWN tile.
 * - Opted in, idle: your own card is a large, inviting card with a black `II` strap and a
 *   "Pull up to speak" cue; other people's idle cards are small and static.
 * - Draft / pending Speaker / active pair: full `RoleCard`, black strap parked UP, rising in.
 *   Pulling the strap down cancels (Speaker) or ends (once allowed). No Cancel pill.
 * - Incoming request on the Listener's own tile: the card pulses; pulling the strap up accepts,
 *   a small `Not now` link declines. No Accept / Decline / Respond buttons.
 * - Observers (3+ people, active round) get a small bell on their own tile.
 */
import { useEffect, useRef, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { AudioLines, Bell, Check, ChevronUp } from 'lucide-react';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { CallTile } from '@/lib/calls/use-call';
import type { CardSide } from '@/app/data/call-listening-game';
import { callRoleCardSide } from './call-stage-listening';
import { ConnectionBars } from './ConnectionBars';
import { CardStrapBar, RoleCard, type RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { TilePrinciple } from './call-tile-principle';

// The name row stops short of what sits bottom-right: the card at its size on this tile; during a round, an observer's
// bell beside it too (review round 29).
const NAME_RESERVE = 'right-12 [@container_(min-height:150px)]:right-[4.5rem] [@container_(min-height:210px)]:right-20';
// A tile under 200px wide keeps the plain reserve so the name still shows (round 30: 88px tiles in a crowded short
// window; the bell may cover it). Round 31: the narrow rule is a max-width, so it never overrides the taller reserves.
const NAME_RESERVE_ROUND = 'right-24 [@container_(max-width:199px)]:right-12 [@container_(min-height:150px)]:right-[7.5rem] [@container_(min-height:210px)]:right-32';
const TILE_TEXT = 'rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white';

export interface CallTileListeningProps {
  hasCard: boolean;
  cardSide: CardSide | null;
  /** The viewer's own tile: only here are cards interactive and cues shown. */
  isSelf?: boolean;
  /** True when the wearer can pull their own idle card strap UP to start a Speaker draft. */
  canSlideUp: boolean;
  onSlideUp?: () => void;
  /** True when the wearer can pull their raised strap DOWN to cancel or end. */
  canSlideDown: boolean;
  onSlideDown?: () => void;
  /** Valid opted-in partner target while local Speaker is drafting (non-opted-in tiles untouched). */
  canSelectAsPartner?: boolean;
  isSelectedPartner?: boolean;
  /** Somebody is picked: the other tiles' "Select as listener" steps back. */
  partnerPicked?: boolean;
  onSelectPartner?: () => void;
  /** Incoming pending request on the Listener's own tile (never auto-expanded until they pull up). */
  incomingRequest?: {
    speakerName: string;
    busy: boolean;
    onPullUp: () => void;
    onNotNow: () => void;
  } | null;
  /** Presser's tile highlights briefly when the bell is rung. */
  isRinging?: boolean;
  /** Observer's own bell (3+ people, active round, not in the pair). */
  ringAction?: { busy: boolean; onRing: () => void } | null;
  /** Own tile of a person who has not opted in: open the principle. */
  onReviewPrinciple?: (() => void) | null;
  /** Short transient line on this tile ("Say why out loud", "No one else has opted in yet"). */
  notice?: string | null;
  /** A round is open in the room: the Speaking badge hides (UAT 3), the cards carry the room. */
  roundOpen?: boolean;
  /** P1767 (founder): while a round runs, an idle card is not drawn; the person still counts as opted in (`hasCard`). */
  hideIdleCard?: boolean;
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

function TileNotice({ text }: { text: string }) {
  return (
    <span
      role="status"
      data-testid="tile-notice"
      className="pointer-events-none absolute inset-x-2 top-2 z-30 mx-auto w-fit max-w-[calc(100%-1rem)] rounded-full bg-black/80 px-3 py-1 text-center text-xs font-medium text-white shadow-lg animate-in fade-in slide-in-from-top-1 duration-300"
    >
      {text}
    </span>
  );
}

/** Pointer handling for "pull the strap up": a short upward drag, or a tap, fires once. */
function usePullUp(enabled: boolean, onPull?: () => void) {
  const startY = useRef<number | null>(null);
  const dragged = useRef(false);
  return {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (!enabled) return;
      e.stopPropagation();
      startY.current = e.clientY;
      dragged.current = false;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<HTMLButtonElement>) => {
      if (!enabled || startY.current === null || dragged.current) return;
      if (e.clientY - startY.current <= -18) {
        dragged.current = true;
        startY.current = null;
        onPull?.();
      }
    },
    onPointerUp: (e: PointerEvent<HTMLButtonElement>) => {
      startY.current = null;
      e.stopPropagation();
    },
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      if (dragged.current) {
        dragged.current = false;
        return;
      }
      if (enabled) onPull?.();
    },
  };
}

/** The miniature card face: light card, black `II` strap across the lower band. */
function MiniCard({ size, highlight = false }: { size: 'own' | 'other'; highlight?: boolean }) {
  return (
    <span
      className={cn(
        'relative flex aspect-[54/85] flex-col items-center justify-between overflow-hidden rounded-lg border shadow-lg',
        // Sized to the TILE (the overlay wrapper is a size container), not the window: a 6-person grid has small tiles on a desktop too.
        size === 'own'
          ? 'w-9 border-white/70 bg-neutral-100 [@container_(min-height:150px)]:w-14 [@container_(min-height:210px)]:w-16'
          : 'w-8 border-white/30 bg-neutral-300/85 [@container_(min-height:150px)]:w-9',
        // Under the request sits a Not now, so its card needs a taller tile to grow.
        highlight && 'ring-4 ring-blue-500 [@container_(min-height:150px)]:w-9 [@container_(min-height:185px)]:w-14 [@container_(min-height:240px)]:w-16',
      )}
    >
      <span aria-hidden="true" className={cn('mt-[18%] h-1 rounded-full bg-neutral-400', size === 'own' ? 'w-8' : 'w-4')} />
      <CardStrapBar className={cn('rounded-[2px]', size === 'own' ? 'h-5' : 'h-3')} testId="tile-card-idle-strap" />
      <span aria-hidden="true" className={cn('mb-[14%] h-1 rounded-full bg-neutral-300', size === 'own' ? 'w-6' : 'w-3')} />
    </span>
  );
}

/** Your own idle card: the main thing to do in the room. Pull (or tap) the strap up to speak. */
function OwnIdleCard({ onSlideUp }: { onSlideUp?: () => void }) {
  const pull = usePullUp(true, onSlideUp);
  return (
    <button
      type="button"
      data-testid="tile-card-down"
      aria-label={LISTENING_GAME_UI.cardIdleLabel}
      title={LISTENING_GAME_UI.slideStrapUp}
      {...pull}
      className="group flex cursor-grab flex-col items-center gap-1 rounded-xl p-1 motion-safe:transition-transform motion-safe:animate-in motion-safe:slide-in-from-top-6 motion-safe:fade-in motion-safe:duration-200 motion-safe:hover:-translate-y-1 active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white touch-none"
    >
      <span
        data-testid="tile-pull-up-cue"
        className="inline-flex items-center gap-0.5 rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white shadow group-hover:bg-blue-700"
      >
        <ChevronUp className="h-3.5 w-3.5 motion-safe:animate-bounce" style={{ animationIterationCount: 4 }} aria-hidden="true" />
        <span className="max-sm:sr-only">{LISTENING_GAME_UI.pullUpToSpeak}</span>
      </span>
      <MiniCard size="own" />
    </button>
  );
}

/** Incoming request on the Listener's own tile: pull up to listen, or say Not now. */
function TileCardIncoming({ incoming }: { incoming: NonNullable<CallTileListeningProps['incomingRequest']> }) {
  const pull = usePullUp(!incoming.busy, incoming.onPullUp);
  return (
    <div data-testid="tile-card-incoming" className="flex flex-col items-center gap-0.5">
      {/* UAT 3: no "{name} asks you to listen" label; the pulsing card and a small Not now under it say it. */}
      <button
        type="button"
        data-testid="tile-accept-round"
        aria-label={LISTENING_GAME_UI.pullUpToListen}
        title={LISTENING_GAME_UI.pullUpToListen}
        disabled={incoming.busy}
        {...pull}
        className="flex cursor-grab flex-col items-center gap-1 rounded-xl p-1 isolate active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white touch-none disabled:opacity-60"
      >
        {/* Somebody is waiting for this tap (founder, P1767): larger than the idle cue, ringed, with a soft halo
            (never a fade: a half-faded button reads as switched off). */}
        <span className="relative inline-flex items-center gap-0.5 rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white shadow-lg ring-2 ring-white max-sm:[@container_(min-height:150px)]:px-3 max-sm:[@container_(min-height:150px)]:py-1 max-sm:[@container_(min-height:150px)]:text-sm [@container_(min-height:190px)]:gap-1 [@container_(min-height:190px)]:px-4 [@container_(min-height:190px)]:py-1.5 [@container_(min-height:190px)]:text-base max-sm:[@container_(min-height:190px)]:px-4 max-sm:[@container_(min-height:190px)]:py-1.5 max-sm:[@container_(min-height:190px)]:text-base">
          <span aria-hidden="true" className="absolute -inset-1.5 -z-10 rounded-full bg-blue-400/70 motion-safe:animate-pulse" />
          <ChevronUp className="h-3.5 w-3.5 motion-safe:animate-bounce" aria-hidden="true" />
          <span className="whitespace-nowrap max-sm:hidden">{LISTENING_GAME_UI.pullUp}</span>
          <span className="sm:hidden" aria-hidden="true">{LISTENING_GAME_UI.accept}</span>
        </span>
        <MiniCard size="own" highlight />
      </button>
      <button
        type="button"
        data-testid="tile-not-now"
        disabled={incoming.busy}
        onClick={(e) => {
          e.stopPropagation();
          incoming.onNotNow();
        }}
        className="min-h-9 rounded-md px-1.5 text-[11px] font-medium text-white/85 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
      >
        {LISTENING_GAME_UI.notNow}
      </button>
    </div>
  );
}

function TileRingButton({ action }: { action: NonNullable<CallTileListeningProps['ringAction']> }) {
  return (
    <button
      type="button"
      data-testid="tile-ring"
      aria-label={LISTENING_GAME_UI.ringBellAction}
      title={LISTENING_GAME_UI.ringBellAction}
      disabled={action.busy}
      onClick={(e) => {
        e.stopPropagation();
        action.onRing();
      }}
      className="flex h-10 w-10 items-center justify-center rounded-full border border-blue-400 bg-neutral-900/80 text-white shadow-md hover:bg-neutral-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-50"
    >
      <Bell className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

function TileCardActive({
  side,
  canSlideDown,
  onSlideDown,
}: {
  side: RoleCardSide;
  canSlideDown: boolean;
  onSlideDown?: () => void;
}) {
  return (
    <div className="pointer-events-none absolute inset-y-2 right-2 z-10 flex max-w-[38%] flex-col items-end justify-center gap-1">
      <div
        data-testid="tile-role-card-view"
        className="pointer-events-auto relative h-full max-h-[15rem] aspect-[54/85] max-w-full motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-50 motion-safe:slide-in-from-bottom-10 motion-safe:duration-200"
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
  );
}

function CompactPinnedTile({
  tile,
  videoRef,
  mutedLabel,
  speakingRing,
  listening,
  sideSpec,
}: {
  tile: CallTile;
  videoRef: RefObject<HTMLVideoElement | null>;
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
        {/* P1843: out of the flow, so the role card sets the tile's height, never the picture: an upright phone camera made
            the tiles so tall that the round under them left the screen. */}
        <div className="absolute inset-0 flex items-center justify-center">
          {tile.video ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption -- live call video: there is no caption source
            <video ref={videoRef} data-testid="call-video" autoPlay playsInline muted={tile.isLocal} className={cn('h-full w-full object-cover', tile.isLocal && '-scale-x-100')} />
          ) : (
            <PersonAvatar person={{ name: tile.name, hasPledged: false }} size="md" />
          )}
        </div>
        {/* With the principle button (an icon here) in the bottom-right corner, the name stops short of it. */}
        <span
          data-testid="compact-tile-name"
          className={cn('absolute bottom-1 left-1 flex items-center gap-1', TILE_TEXT, listening.onReviewPrinciple ? 'max-w-[calc(100%-3.25rem)]' : 'max-w-[calc(100%-0.5rem)]')}
        >
          <ConnectionBars quality={tile.quality} />
          <span className="min-w-0 truncate">{tile.name}</span>
        </span>
        {tile.micMuted && <span data-testid="call-tile-muted" className={`absolute left-1 top-1 ${TILE_TEXT}`}>{mutedLabel}</span>}
        {listening.onReviewPrinciple && <TilePrinciple optedIn={listening.hasCard} onClick={listening.onReviewPrinciple} className="absolute bottom-1 right-1" />}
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

function TileBottomRight({ children }: { children: ReactNode }) {
  return <div className="absolute right-2 bottom-2 z-20 flex items-end gap-2">{children}</div>;
}

function TileIdleArea({ listening }: { listening: CallTileListeningProps }) {
  const { hasCard, isSelf, incomingRequest, canSlideUp, onSlideUp, ringAction, hideIdleCard } = listening;
  let main: ReactNode = null;
  if (hasCard && incomingRequest) main = <TileCardIncoming incoming={incomingRequest} />;
  else if (hasCard && isSelf && canSlideUp) main = <OwnIdleCard onSlideUp={onSlideUp} />;
  else if (hasCard && !hideIdleCard) {
    main = (
      <div data-testid="tile-card-down" aria-label={LISTENING_GAME_UI.cardIdleLabel} className="pointer-events-none">
        {/* The large card is the invitation to pull; a card that cannot be pulled right now stays small. */}
        <MiniCard size="other" />
      </div>
    );
  }
  if (!main && !ringAction) return null;
  return (
    <TileBottomRight>
      {ringAction && <TileRingButton action={ringAction} />}
      {main}
    </TileBottomRight>
  );
}

function TileListeningOverlays({
  listening,
  sideSpec,
}: {
  listening: CallTileListeningProps;
  sideSpec: RoleCardSide | null;
}) {
  return (
    // A size container the size of the tile, so the cards can be sized to the tile ([@container_...] above).
    <div className="absolute inset-0 [container-type:size]">
      {listening.isRinging && <TileRingBadge />}
      {listening.notice && <TileNotice text={listening.notice} />}
      {listening.onReviewPrinciple && (
        <TilePrinciple optedIn={listening.hasCard} onClick={listening.onReviewPrinciple} className="absolute bottom-9 left-2" />
      )}
      {!(listening.hasCard && sideSpec) && <TileIdleArea listening={listening} />}
      {listening.hasCard && sideSpec && (
        <TileCardActive side={sideSpec} canSlideDown={listening.canSlideDown} onSlideDown={listening.onSlideDown} />
      )}
      {listening.canSelectAsPartner && (
        <span
          data-testid="tile-select-partner-badge"
          className={cn(
            // Visual QA (phones): never wider than the tile; a narrow tile gets the smaller text and the label truncates.
            // P1767: on a short tile it sits above the middle, clear of the name.
            'pointer-events-none absolute left-1/2 top-[36%] [@container_(min-height:120px)]:top-1/2 z-20 inline-flex min-h-10 max-w-[calc(100%-0.5rem)] -translate-x-1/2 -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-blue-600 px-2 text-xs font-semibold text-white shadow-lg [@container_(min-width:200px)]:px-4 [@container_(min-width:200px)]:text-sm',
            (listening.isSelectedPartner || !listening.partnerPicked) && 'ring-2 ring-white',
            // Somebody else is picked: still there to switch to, but quiet (founder, P1767).
            listening.partnerPicked && !listening.isSelectedPartner && 'border border-blue-400 bg-blue-950 font-medium text-blue-100 shadow-none',
            !listening.partnerPicked && '[@container_(min-height:120px)]:min-h-12 [@container_(min-width:200px)]:px-6 [@container_(min-width:200px)]:text-base',
          )}
        >
          {listening.isSelectedPartner && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          {listening.isSelectedPartner ? (
            <>
              {/* A narrow tile has no room for the whole label (the tile's own name carries it). */}
              <span className="truncate [@container_(min-width:200px)]:hidden">{LISTENING_GAME_UI.listenerLabel}</span>
              <span className="hidden truncate [@container_(min-width:200px)]:inline">{LISTENING_GAME_UI.selectedPartner}</span>
            </>
          ) : (
            <>
              <span className="truncate [@container_(min-width:120px)]:hidden">{LISTENING_GAME_UI.selectShort}</span>
              <span className="hidden truncate [@container_(min-width:120px)]:inline">{LISTENING_GAME_UI.selectToListen}</span>
            </>
          )}
        </span>
      )}
    </div>
  );
}

function resolveCardStateAttr(listening: CallTileListeningProps | undefined): string {
  if (!listening?.hasCard) return 'none';
  if (listening.cardSide) return listening.cardSide;
  if (listening.incomingRequest) return 'incoming';
  return listening.hideIdleCard ? 'none' : 'down';
}

function TileMediaAndStatus({
  tile,
  videoRef,
  speakingLabel,
  mutedLabel,
  roundOpen,
  choose,
}: {
  tile: CallTile;
  videoRef: RefObject<HTMLVideoElement | null>;
  speakingLabel: string;
  mutedLabel: string;
  roundOpen: boolean;
  /** A person to pick while nobody is picked yet. */
  choose: boolean;
}) {
  return (
    <>
      {tile.video ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- live call video: there is no caption source
        <video ref={videoRef} data-testid="call-video" autoPlay playsInline muted={tile.isLocal} className={cn('h-full w-full object-cover', tile.isLocal && '-scale-x-100')} />
      ) : (
        <PersonAvatar person={{ name: tile.name, hasPledged: false }} size="lg" />
      )}
      {/* The tile behind "Select as listener" darkens, so the button stands out from a blue avatar (founder, P1767); the name stays bright. */}
      {choose && <span aria-hidden="true" data-testid="tile-choose-dim" className="pointer-events-none absolute inset-0 bg-black/55" />}
      {/* UAT 3: Speaking sits on the left beside the name, clear of the card, and hides while a round is open. */}
      {/* Visual QA (phones): the row is a width container; on a narrow tile Speaking is an icon (its word stays for screen
          readers), so the name keeps the room. */}
      {/* The tile is a size container here too, so the row stops short of the card at its size on this tile (a taller
          tile has a wider card, review round 28). */}
      <span className="pointer-events-none absolute inset-0 [container-type:size]">
        <span className={cn('absolute bottom-2 left-2 [container-type:inline-size]', roundOpen ? NAME_RESERVE_ROUND : NAME_RESERVE)}>
          <span className="flex min-w-0 items-center gap-1">
            <span className={`flex min-w-0 items-center gap-1 ${TILE_TEXT}`}>
              <ConnectionBars quality={tile.quality} className="pointer-events-auto" />
              <span className="min-w-0 truncate">{tile.name}</span>
            </span>
            {tile.isSpeaking && !roundOpen && (
              <span data-testid="call-tile-speaking" title={speakingLabel} className={`pointer-events-auto inline-flex shrink-0 items-center ${TILE_TEXT}`}>
                <AudioLines className="h-3.5 w-3.5 [@container_(min-width:11rem)]:hidden" aria-hidden="true" />
                <span className="sr-only [@container_(min-width:11rem)]:not-sr-only">{speakingLabel}</span>
              </span>
            )}
          </span>
        </span>
      </span>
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
    : cn('hover:ring-blue-400', listening.partnerPicked ? '' : 'ring-4 ring-blue-500');
}

/** A person to pick while nobody is picked yet. */
function isChoosing(listening: CallTileListeningProps | undefined): boolean {
  return Boolean(listening?.canSelectAsPartner && !listening.partnerPicked);
}

function partnerLabel(listening: CallTileListeningProps | undefined): string {
  return listening?.isSelectedPartner ? LISTENING_GAME_UI.selectedPartner : LISTENING_GAME_UI.selectToListen;
}

export function CallTileView({ tile, speakingLabel, mutedLabel, listening }: CallTileViewProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const sideSpec = listening?.hasCard && listening.cardSide ? callRoleCardSide(listening.cardSide) : null;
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
      <TileMediaAndStatus tile={tile} videoRef={ref} speakingLabel={speakingLabel} mutedLabel={mutedLabel} roundOpen={Boolean(listening?.roundOpen)} choose={isChoosing(listening)} />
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
        aria-pressed={Boolean(listening?.isSelectedPartner)}
        data-partner-selected={listening?.isSelectedPartner ? 'true' : undefined}
        aria-label={`${partnerLabel(listening)}: ${tile.name}`}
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
