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
import { Button } from '@/components/ui/button';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { cn } from '@/lib/utils';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CallTileView } from './call-tile';
import { StreamVideo, TrackVideo } from './CallVideo';
import type { ScreenModel } from './call-screen-model';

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

function GroupStage({ call }: { call: UseCall }) {
  const n = call.tiles.length;
  return (
    <div className={cn('grid h-full w-full content-center gap-2 overflow-y-auto p-3', n <= 1 ? 'grid-cols-1' : n <= 4 ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3')}>
      {call.tiles.map((t) => (
        <CallTileView key={t.identity} tile={t} speakingLabel={ROOM_CALL_COPY.speaking} mutedLabel={ROOM_CALL_COPY.mutedMark} />
      ))}
    </div>
  );
}

export function CallStage({ model, call, preview, onOk }: { model: ScreenModel; call: UseCall; preview: MediaStream | null; onOk: () => void }) {
  if (model.mode === 'direct') return <DirectStage model={model} call={call} />;
  if (model.mode === 'group') return <GroupStage call={call} />;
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
