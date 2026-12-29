/**
 * @file call-tile.tsx
 * @description One person in a call: their picture, or their voice while the camera is off, with their name, a muted mark
 * and whether they opted in. During a round the role card stands beside the picture on a phone (RoundRow in
 * CallStage.tsx) and in its bottom-right corner on a desktop (`card="corner"`). P1857 round 5: the opt-in word stands in
 * the picture's top left (D61), and on a desktop the box takes the video's shape where filling it would cut much (D60).
 */
import { useLanguage } from '@/i18n/use-language';
import { useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { getFirstName } from '@/app/components/partners/utils';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { CallTile } from '@/lib/calls/use-call';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { callRoleCardSide, type CallTileListeningProps } from './call-stage-listening';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { OptInMark } from './call-tile-principle';
import { CallRoleCard } from './call-role-card';
import { ConnectionBars, CornerBars } from './ConnectionBars';
import { phoneCameraRatio, useVideoRatio } from './picture-fit';
import { usePictureFade } from './use-picture-fade';
import { PictureRoom } from './PictureRoom';
import { CORNER_UNDER_BAR } from './room/room-style';
import { MutedMark } from './MutedMark';
import { useDrawn } from './room/hidden-controls-context';

interface CallTileViewProps {
  tile: CallTile;
  speakingLabel: string;
  mutedLabel: string;
  listening?: CallTileListeningProps;
  /** `small`: a strip or your own small picture. The name is shorter there and a camera that is off shows the person. */
  small?: boolean;
  /** Where this tile draws the role card itself. `none`: the stage draws it beside the picture. */
  card?: 'corner' | 'none';
  /** The picture runs on under the top bar (a phone's large picture): its top left corner starts below the bar. */
  underBar?: boolean;
  /** D60, a desktop: the box gives way to the video's own shape rather than cut more than a tenth of it. `corner`: your own
   *  small picture, which keeps to its corner. */
  fit?: 'centre' | 'corner';
  /** Something stands in the bottom right corner (your own small picture): the name stops before it. */
  clearCorner?: boolean;
  /** D50: the person's photo, colour and pledge state when known; without it, the initials of the tile's name. */
  author?: ChatAuthor;
  /** D87, a phone while a round runs and its pair is on the stage: "You", the check alone, the bars only when weak. */
  duringRound?: boolean;
  /** Round 11, D122: your own small picture on a phone: no name over it, the bars only when weak. */
  ownOnPhone?: boolean;
  /** Round 12, D131: no opt-in mark on it (your own picture in a phone's strip: More has "Review principle"). */
  noMark?: boolean;
  className?: string;
}

function TileRingBadge() {
  useLanguage();
  return (
    <span
      data-testid="tile-ringing-badge"
      className="absolute right-2 top-2 z-20 inline-flex items-center gap-1 rounded-full bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white shadow-lg ring-2 ring-white"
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
      className="pointer-events-none absolute inset-x-2 top-9 z-30 mx-auto w-fit max-w-[calc(100%-1rem)] rounded-full bg-black/80 px-3 py-1 text-center text-xs font-medium text-white shadow-lg animate-in fade-in slide-in-from-top-1 duration-300"
    >
      {text}
    </span>
  );
}

/** D50: the person in the middle of a camera that is off. It grows with the picture and hides where it would sit on the
 *  name row (a round's pair on a 320 px phone in a group is two rows of about 28 px). */
const AVATAR_SIZE = '[@container(min-height:200px)]:!h-16 [@container(min-height:200px)]:!w-16 [@container(min-height:200px)]:!text-xl [@container(min-height:320px)]:!h-24 [@container(min-height:320px)]:!w-24 [@container(min-height:320px)]:!text-2xl';

/** A phone's 64 px strip picture leaves 44 px above its name row: the person there is a size smaller, clear of the name. */
const STRIP_AVATAR = '[@container(max-height:50px)]:!h-8 [@container(max-height:50px)]:!w-8 [@container(max-height:50px)]:!text-xs';

function personOf(tile: CallTile, author?: ChatAuthor) {
  return { name: author?.name ?? tile.name, avatarUrl: author?.avatarUrl ?? null, avatarColor: author?.avatarColor ?? undefined, hasPledged: author?.hasPledged ?? false };
}

function Picture({ tile, small, inCorner, ownOnPhone, author, onRatio }: { tile: CallTile; small: boolean; inCorner: boolean; ownOnPhone: boolean; author?: ChatAuthor; onRatio: (ratio: number | null) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const ratio = useVideoRatio(ref, tile.video ?? null, ownOnPhone ? phoneCameraRatio() : inCorner ? null : undefined);
  useEffect(() => onRatio(ratio), [ratio, onRatio]);
  useDrawn('picture', Boolean(tile.video));
  usePictureFade(ref, tile.video ?? null);
  useEffect(() => {
    const el = ref.current;
    const track = tile.video;
    if (!el || !track) return;
    track.attach(el);
    return () => { track.detach(el); };
  }, [tile.video]);
  // P1843: out of the flow, so a picture never sets its tile's size. A small tile's person sits above its name row,
  // which would otherwise cover them on a phone's 64 px strip tile.
  return (
    <div className={cn('absolute inset-0 flex items-center justify-center', !tile.video && '[container-type:size]', small && !tile.video && !ownOnPhone && 'pb-5')}>
      {tile.video
        // eslint-disable-next-line jsx-a11y/media-has-caption -- live call video: there is no caption source
        ? <video ref={ref} data-testid="call-video" autoPlay playsInline muted={tile.isLocal} className={cn('h-full w-full object-cover', tile.isLocal && '-scale-x-100')} />
        : small
          ? <PersonAvatar person={personOf(tile, author)} size="sm" className={STRIP_AVATAR} />
          : <span data-testid="tile-avatar" className="hidden [@container(min-height:92px)]:block"><PersonAvatar person={personOf(tile, author)} size="sm" className={AVATAR_SIZE} /></span>}
    </div>
  );
}

/** Your own small picture on a phone: you know it is you, so it carries only what you may have missed (round 11, D122). */
function OwnMarks({ tile, mutedLabel, speakingLabel }: { tile: CallTile; mutedLabel: string; speakingLabel: string }) {
  return (
    <>
      <CornerBars quality={tile.quality} name={tile.name} onlyWhenWeak />
      {tile.micMuted && <span className="absolute bottom-1.5 right-1.5 z-10 flex"><MutedMark label={mutedLabel} own /></span>}
      {tile.isSpeaking && <span data-testid="call-tile-speaking" className="sr-only">{speakingLabel}</span>}
    </>
  );
}

/** The name row stops short of what stands in the corner: the role card, or your own small picture. */
function NameRow({ tile, small, mutedLabel, speakingLabel, besideCard, cardBeside, duringRound, toTheEdge }: {
  tile: CallTile; small: boolean; mutedLabel: string; speakingLabel: string; besideCard: boolean; cardBeside: boolean; duringRound: boolean;
  /** The picture runs on under the phone's own bottom bar while the controls are hidden (P1909); its name does not. */
  toTheEdge: boolean;
}) {
  useLanguage();
  const you = duringRound && tile.isLocal;
  return (
    // The one card is 56% of the picture (300 px at most), whoever reads it, so the name stops short of it; your own small
    // picture takes less (on a phone up to 144 px and its margins, D122).
    <span className={cn('absolute left-1.5 z-10 flex items-center gap-1', toTheEdge ? 'bottom-[calc(0.375rem+var(--edge-bottom,0px))]' : 'bottom-1.5', !besideCard ? 'max-w-[calc(100%-0.75rem)]' : cardBeside ? 'max-w-[calc(44%-1rem)]' : 'max-w-[calc(70%-1rem)] max-lg:max-w-[min(calc(70%-1rem),calc(100%-10.25rem))]')}>
      <span className={cn('flex min-w-0 items-center rounded-md bg-black/55 px-1.5 py-0.5 font-medium text-white', small ? 'text-[11px]' : 'text-xs')}>
        <ConnectionBars quality={tile.quality} className="mr-1" onlyWhenWeak={duringRound} />
        <span data-testid="call-tile-name" className="truncate">{you ? LISTENING_GAME_UI.you : small ? getFirstName(tile.name) : tile.name}</span>
        {tile.isLocal && !small && !you && <span className="shrink-0 whitespace-pre"> {LISTENING_GAME_UI.youSuffix}</span>}
      </span>
      {tile.micMuted && <MutedMark label={mutedLabel} own={tile.isLocal} />}
      {tile.isSpeaking && <span data-testid="call-tile-speaking" className="sr-only">{speakingLabel}</span>}
    </span>
  );
}

/** What the tile says about itself to tests and to the page's own code. */
function tileData(tile: CallTile, listening?: CallTileListeningProps) {
  const yes = (on: boolean | undefined) => (on ? 'true' : undefined);
  return {
    'data-identity': tile.identity,
    'data-participant-id': tile.identity,
    'data-local': yes(tile.isLocal),
    'data-speaking': yes(tile.isSpeaking),
    'data-muted': yes(tile.micMuted),
    'data-ringing': yes(listening?.isRinging),
    'data-card-state': listening?.cardSide ?? 'none',
    'data-opted-in': yes(listening?.optedIn),
    'data-opt-in': listening?.optIn ?? undefined,
  };
}

export function CallTileView({ tile, speakingLabel, mutedLabel, listening, small = false, card = 'corner', underBar = false, fit, clearCorner = false, author, duringRound = false, ownOnPhone = false, noMark = false, className }: CallTileViewProps) {
  useLanguage();
  const [ratio, setRatio] = useState<number | null>(null);
  const side = listening?.cardSide ? callRoleCardSide(listening.cardSide) : null;
  const corner = Boolean(side) && card === 'corner' && !small;
  // A camera that is off keeps the box its place gives it (`className`); one that is on fills its room or takes its own shape.
  const ownShape = fit !== undefined && tile.video;
  const draw = (box?: { width: number; height: number }) => (
    <div
      data-testid="call-tile"
      {...tileData(tile, listening)}
      style={box}
      className={cn('relative h-full w-full overflow-hidden rounded-xl bg-neutral-800 lg:rounded-2xl', tile.isSpeaking && 'ring-2 ring-white/70', className, ownShape && 'aspect-auto h-full max-h-none')}
    >
      <Picture tile={tile} small={small} inCorner={fit === 'corner'} ownOnPhone={ownOnPhone} author={author} onRatio={setRatio} />
      {ownOnPhone ? <OwnMarks tile={tile} mutedLabel={mutedLabel} speakingLabel={speakingLabel} /> : <NameRow tile={tile} small={small} mutedLabel={mutedLabel} speakingLabel={speakingLabel} besideCard={corner || clearCorner} cardBeside={corner} duringRound={duringRound} toTheEdge={underBar} />}
      {listening && <TileListeningMarks listening={listening} small={small} underBar={underBar} checkOnly={duringRound} noMark={noMark} />}
      {corner && side && <CallRoleCard side={side} place="corner" />}
    </div>
  );
  if (!fit) return draw();
  return <PictureRoom ratio={tile.video ? ratio : null} corner={fit === 'corner'}>{draw}</PictureRoom>;
}

/** What a round puts on a picture besides the card: the opt-in mark in the top left corner (D61), the bell's ring opposite
 *  it, and a short notice under both. */
function TileListeningMarks({ listening, small, underBar, checkOnly, noMark }: { listening: CallTileListeningProps; small: boolean; underBar: boolean; checkOnly: boolean; noMark: boolean }) {
  return (
    <>
      {/* A picture too low for two rows (a round on a 320 px phone with lines above it) keeps the name, not the word. */}
      {!noMark && <span className="pointer-events-none absolute inset-0 z-10 [container-type:size]">
      <span data-testid="tile-opt-in-corner" className={cn('pointer-events-auto absolute flex [@container(max-height:52px)]:hidden', small ? 'left-1 top-1' : underBar ? CORNER_UNDER_BAR : 'left-2 top-2')}>
        <OptInMark optedIn={listening.optedIn} state={listening.optIn} small={small} checkOnly={checkOnly} onClick={listening.onReviewPrinciple} />
      </span>
      </span>}
      {listening.isRinging && <TileRingBadge />}
      {listening.notice && <TileNotice text={listening.notice} />}
    </>
  );
}
