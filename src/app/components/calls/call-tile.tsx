/**
 * @file call-tile.tsx
 * @description One person's tile in a call: their video or avatar, name, and the speaking and muted marks. Shared by the
 * development proof page and the chat call panel (P1711); the caller passes the two marks' words.
 */
import { useEffect, useRef } from 'react';
import type { VideoTrack } from 'livekit-client';
import { PersonAvatar } from '@/components/ui/person-avatar';
import type { CallTile } from '@/lib/calls/use-call';

/**
 * Readable on top of any video: a dark backing behind the tile's own text. The tile fills its slot's width (w-full):
 * with only the 16:9 shape and the minimum height, it took 16:9 of 8rem (about 228px) and spilled over its neighbour
 * in the chat panel's narrower slots (visual QA, review round 7). The name is cut with an ellipsis inside the tile.
 */
const TILE_TEXT = 'rounded bg-black/70 px-1.5 py-0.5 text-xs font-medium text-white';

interface CallTileViewProps {
  tile: CallTile;
  speakingLabel: string;
  mutedLabel: string;
}

export function CallTileView({ tile, speakingLabel, mutedLabel }: CallTileViewProps) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    const track: VideoTrack | null = tile.video;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [tile.video]);
  return (
    <div
      data-testid="call-tile"
      data-local={tile.isLocal ? 'true' : 'false'}
      data-speaking={tile.isSpeaking ? 'true' : 'false'}
      data-muted={tile.micMuted ? 'true' : 'false'}
      className={`relative flex aspect-video min-h-[8rem] w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border bg-muted ${tile.isSpeaking ? 'ring-2 ring-blue-500' : ''}`}
    >
      {tile.video ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption -- live call video: there is no caption source
        <video ref={ref} data-testid="call-video" autoPlay playsInline muted={tile.isLocal} className="h-full w-full object-cover" />
      ) : (
        <PersonAvatar person={{ name: tile.name, hasPledged: false }} size="lg" />
      )}
      <span className={`absolute bottom-1 left-2 max-w-[calc(100%-1rem)] truncate ${TILE_TEXT}`}>{tile.name}</span>
      {tile.isSpeaking && <span className={`absolute right-2 top-1 ${TILE_TEXT}`}>{speakingLabel}</span>}
      {tile.micMuted && <span data-testid="call-tile-muted" className={`absolute left-2 top-1 ${TILE_TEXT}`}>{mutedLabel}</span>}
    </div>
  );
}
