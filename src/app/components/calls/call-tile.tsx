/**
 * @file call-tile.tsx
 * @description One person in a call: their picture, or their voice while the camera is off, with their name, a muted mark
 * and whether they opted in. During a round the role card stands beside the picture on a phone (RoundRow in
 * CallStage.tsx) and in its bottom-right corner on a desktop (`card="corner"`).
 */
import { useEffect, useRef } from 'react';
import { Bell, MicOff } from 'lucide-react';
import { getFirstName } from '@/app/components/partners/utils';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { CallTile } from '@/lib/calls/use-call';
import { RoleCard } from '@/app/prototypes/events/prep/RoleCards';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { callRoleCardSide, type CallTileListeningProps } from './call-stage-listening';
import { OptInMark } from './call-tile-principle';
import { ConnectionBars } from './ConnectionBars';

interface CallTileViewProps {
  tile: CallTile;
  speakingLabel: string;
  mutedLabel: string;
  listening?: CallTileListeningProps;
  /** `small`: a strip or your own small picture. The name is shorter there and a camera that is off shows the person. */
  small?: boolean;
  /** Where this tile draws the role card itself. `none`: the stage draws it beside the picture. */
  card?: 'corner' | 'none';
  /** The strip's tiles are too narrow for a name and the check side by side. */
  markInCorner?: boolean;
  /** Something stands in the bottom right corner (your own small picture): the name stops before it. */
  clearCorner?: boolean;
  className?: string;
}

function TileRingBadge() {
  return (
    <span
      data-testid="tile-ringing-badge"
      className="absolute left-2 top-2 z-20 inline-flex items-center gap-1 rounded-full bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white shadow-lg ring-2 ring-white"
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

const WAVE = [30, 55, 85, 60, 100, 70, 45, 80, 35];

/** A camera that is off: a line of sound that moves only while this person is talking. */
function VoiceWave({ moving }: { moving: boolean }) {
  return (
    <span data-testid="tile-voice-wave" data-moving={moving ? 'true' : undefined} aria-hidden="true" className="flex h-10 items-center gap-1">
      {WAVE.map((h, i) => (
        <span key={i} className={cn('w-1 rounded-full bg-white/80', moving && 'motion-safe:animate-bounce')} style={{ height: moving ? `${h}%` : '12%', animationDelay: `${i * 90}ms`, animationDuration: '900ms' }} />
      ))}
    </span>
  );
}

function Picture({ tile, small }: { tile: CallTile; small: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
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
    <div className={cn('absolute inset-0 flex items-center justify-center', small && !tile.video && 'pb-5')}>
      {tile.video
        // eslint-disable-next-line jsx-a11y/media-has-caption -- live call video: there is no caption source
        ? <video ref={ref} data-testid="call-video" autoPlay playsInline muted={tile.isLocal} className={cn('h-full w-full object-cover', tile.isLocal && '-scale-x-100')} />
        : small
          ? <PersonAvatar person={{ name: tile.name, hasPledged: false }} size="sm" />
          : <VoiceWave moving={tile.isSpeaking} />}
    </div>
  );
}

/** The name row stops short of what stands in the corner: the role card, or your own small picture. */
function NameRow({ tile, small, mutedLabel, speakingLabel, listening, besideCard, markInCorner }: {
  tile: CallTile; small: boolean; mutedLabel: string; speakingLabel: string; listening?: CallTileListeningProps; besideCard: boolean; markInCorner: boolean;
}) {
  return (
    <span className={cn('absolute bottom-1.5 left-1.5 z-10 flex items-center gap-1', besideCard ? 'max-w-[calc(70%-1rem)]' : 'max-w-[calc(100%-0.75rem)]')}>
      <span className={cn('flex min-w-0 items-center rounded-md bg-black/55 px-1.5 py-0.5 font-medium text-white', small ? 'text-[11px]' : 'text-xs')}>
        <ConnectionBars quality={tile.quality} className="mr-1" />
        <span data-testid="call-tile-name" className="truncate">{small ? getFirstName(tile.name) : tile.name}</span>
        {tile.isLocal && !small && <span className="shrink-0 whitespace-pre"> {LISTENING_GAME_UI.youSuffix}</span>}
      </span>
      {tile.micMuted && (
        <span data-testid="call-tile-muted" role="img" aria-label={mutedLabel} title={mutedLabel} className="shrink-0 rounded-md bg-black/55 p-1 text-white"><MicOff size={12} aria-hidden="true" /></span>
      )}
      {tile.isSpeaking && <span data-testid="call-tile-speaking" className="sr-only">{speakingLabel}</span>}
      {listening && !markInCorner && <OptInMark optedIn={listening.optedIn} onClick={listening.onReviewPrinciple} />}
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
  };
}

export function CallTileView({ tile, speakingLabel, mutedLabel, listening, small = false, card = 'corner', markInCorner = false, clearCorner = false, className }: CallTileViewProps) {
  const side = listening?.cardSide ? callRoleCardSide(listening.cardSide) : null;
  const corner = Boolean(side) && card === 'corner' && !small;
  return (
    <div
      data-testid="call-tile"
      {...tileData(tile, listening)}
      className={cn('relative h-full w-full overflow-hidden rounded-xl bg-neutral-800 lg:rounded-2xl', tile.isSpeaking && 'ring-2 ring-white/70', className)}
    >
      <Picture tile={tile} small={small} />
      <NameRow tile={tile} small={small} mutedLabel={mutedLabel} speakingLabel={speakingLabel} listening={listening} besideCard={corner || clearCorner} markInCorner={markInCorner} />
      {listening && markInCorner && <span className="absolute right-1 top-1 z-10 flex"><OptInMark optedIn={listening.optedIn} onClick={listening.onReviewPrinciple} /></span>}
      {listening?.isRinging && <TileRingBadge />}
      {listening?.notice && <TileNotice text={listening.notice} />}
      {corner && side && (
        <div data-testid="tile-role-card" className="absolute bottom-2 right-2 w-[30%] min-w-[96px] max-w-[150px]"><RoleCard compact side={side} /></div>
      )}
    </div>
  );
}
