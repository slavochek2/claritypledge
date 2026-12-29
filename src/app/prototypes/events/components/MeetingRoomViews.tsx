/**
 * @file MeetingRoomViews.tsx
 * @description P1746 — Presentational views for EventMeetingRoom: status cards, inline prep,
 * and pre-join lobby. Active meetings render through P1711's CallScreen / CallStage.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { plural, t } from '@lingui/core/macro';
import { Suspense, lazy, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Mic, MicOff, Users, Video, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuth } from '@/auth';
import type { EventWithHost } from '@/app/types';
import type { ChatCall } from '@/app/data/chat-calls';
import { StreamVideo } from '@/app/components/calls/CallVideo';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { DeviceMenu } from '@/app/components/calls/DeviceMenu';
import { switchMic } from '@/lib/audio/mic-owner';
import { rememberDevice } from '@/lib/calls/call-devices';

const rememberSpeaker = (id: string) => rememberDevice('speaker', id);
import { offersPreparation } from '../series-recipes';
import { usePrepState } from '../prep/use-prep-state';
import { formatScheduleLine, type LocalMediaState } from './meeting-room-model';

const PrepFlow = lazy(() => import('../prep/EventPrepPage').then((m) => ({ default: m.PrepFlow })));

export function MicDeniedInstructions({ onRetry, inMeeting }: { onRetry?: () => void; inMeeting?: boolean }) {
  useLanguage();
  return (
    <div
      role="status"
      data-testid="meeting-mic-instructions"
      className="rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-left text-sm text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <p className="font-medium">
        {inMeeting ? t`You joined muted because your microphone is blocked or unavailable.` : t`Microphone unavailable — you will join muted.`}
      </p>
      <p className="mt-1 text-xs opacity-90">
        <Trans>To turn on your microphone: open your browser&apos;s site settings (click the lock or settings icon in the address bar), allow Microphone access, then try again.</Trans>
      </p>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" className="mt-2 min-h-9" onClick={onRetry} data-testid="meeting-mic-retry">
          <Trans>Try microphone again</Trans>
        </Button>
      )}
    </div>
  );
}

export function MeetingStatusCard({
  testId,
  event,
  message,
  detail,
  chatHref,
  action,
}: {
  testId: string;
  event: EventWithHost;
  message: string;
  detail?: string;
  chatHref: string;
  action?: ReactNode;
}) {
  useLanguage();
  return (
    <div data-testid={testId} className="mx-auto flex min-h-[calc(100vh-5rem)] max-w-md flex-col items-center justify-center gap-4 px-4 py-10 text-center">
      <h1 className="text-xl font-semibold text-foreground sm:text-2xl">{event.title}</h1>
      <p className="text-sm text-muted-foreground">{formatScheduleLine(event)}</p>
      <p className="text-base font-medium text-foreground">{message}</p>
      {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
        <Button asChild variant="outline" className="min-h-11" data-testid="meeting-chat-link">
          <Link to={chatHref}><Trans>Open event chat</Trans></Link>
        </Button>
        {action}
      </div>
      <Link to={`/events/${event.slug}`} className="text-sm text-muted-foreground underline underline-offset-4">
        <Trans>Back to event</Trans>
      </Link>
    </div>
  );
}

export function InlineMeetingPrep({ event, onBack }: { event: EventWithHost; onBack: () => void }) {
  useLanguage();
  const { user, session } = useAuth();
  const viewerId = session?.user?.id ?? user?.id;
  const hasPrep = offersPreparation(event);
  const state = usePrepState(hasPrep ? event : null, viewerId);

  return (
    <div data-testid="meeting-inline-prep" className="mx-auto max-w-3xl px-4 py-6">
      <div className="mb-4 flex items-center justify-between border-b pb-3">
        <Button type="button" variant="ghost" className="min-h-10 gap-1.5" onClick={onBack} data-testid="meeting-prep-back">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <Trans>Back to meeting room</Trans>
        </Button>
      </div>
      {hasPrep && viewerId ? (
        state.loading ? (
          <Skeleton className="h-40 w-full rounded-xl" />
        ) : state.error ? (
          <p className="py-8 text-center text-sm text-muted-foreground"><Trans>Could not load preparation right now.</Trans></p>
        ) : (
          <Suspense fallback={<Skeleton className="h-40 w-full rounded-xl" />}>
            <PrepFlow event={event} groupChatUrl={null} state={state} viewerId={viewerId} room={{ onStep: onBack, active: true, headSlot: null }} />
          </Suspense>
        )
      ) : (
        <div className="space-y-4 py-8 text-center">
          <h2 className="text-lg font-semibold"><Trans>Prepare for {event.title}</Trans></h2>
          <p className="text-sm text-muted-foreground"><Trans>Review the Clarity process before joining the meeting.</Trans></p>
          <div className="flex justify-center gap-3">
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/prepare"><Trans>Open preparation guide</Trans></Link>
            </Button>
            <Button type="button" className="min-h-11" onClick={onBack}>
              <Trans>Return to meeting room</Trans>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}


function LobbyPreviewCard({ media }: { media: LocalMediaState }) {
  useLanguage();
  const muted = media.micMuted || media.micDenied;
  // P1777 D1: the lobby keeps its two buttons; the arrows beside them choose the devices. No call connection is made.
  const actions = { pick: (kind: 'mic' | 'cam' | 'speaker', id: string) => (kind === 'cam' ? media.switchCamera(id) : kind === 'mic' ? switchMic(id) : Promise.resolve(true).then(() => { rememberSpeaker(id); return true; })), inUse: media.deviceInUse };
  return (
    <div className="overflow-hidden rounded-xl border bg-muted">
      <div className="relative flex aspect-video w-full items-center justify-center bg-neutral-900 text-white">
        {media.previewStream && media.cameraOn ? (
          <StreamVideo stream={media.previewStream} />
        ) : (
          <div className="flex flex-col items-center gap-2 text-sm text-white/75" data-testid="meeting-camera-off">
            <VideoOff className="h-8 w-8" aria-hidden="true" />
            <span>{media.cameraDenied ? t`Camera unavailable — you can join with camera off` : t`Camera is off`}</span>
          </div>
        )}
      </div>
      <div className="flex items-center justify-center gap-3 p-3">
        <Button type="button" variant={muted ? 'destructive' : 'outline'} size="sm" className="min-h-10 gap-1.5" onClick={media.toggleMic} data-testid="lobby-mic-toggle">
          {muted ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
          {muted ? t`Muted` : t`Mic on`}
        </Button>
        <DeviceMenu variant="arrow" tone="light" sections={['mic']} actions={actions} className="hidden sm:flex" />
        <Button type="button" variant="outline" size="sm" className="min-h-10 gap-1.5" onClick={() => void media.toggleCamera()} data-testid="lobby-camera-toggle">
          {media.cameraOn ? <Video className="h-4 w-4" aria-hidden="true" /> : <VideoOff className="h-4 w-4" aria-hidden="true" />}
          {media.cameraOn ? t`Camera on` : t`Camera off`}
        </Button>
        <DeviceMenu variant="arrow" tone="light" sections={['cam']} actions={actions} className="hidden sm:flex" />
        {/* P1777 D1: on a phone the two arrows do not fit beside the buttons; one control opens both lists. */}
        <DeviceMenu variant="sheet" tone="light" sections={['mic', 'cam']} actions={actions} className="sm:hidden" />
      </div>
    </div>
  );
}

function whoIsInLabel(callState: ChatCall | null): string {
  if (callState?.people && callState.people > 0) {
    return plural(callState.people, { one: '# person in the meeting', other: '# people in the meeting' });
  }
  return callState ? t`Meeting is open` : t`No one has joined yet`;
}

export function MeetingLobbyView({
  event,
  callState,
  media,
  joining,
  refusal,
  onJoin,
}: {
  event: EventWithHost;
  callState: ChatCall | null;
  media: LocalMediaState;
  joining: boolean;
  /** Why the last try was refused. */
  refusal: ReactNode;
  onJoin: () => void;
}) {
  useLanguage();
  return (
    <div data-testid="meeting-lobby" className="mx-auto flex min-h-[calc(100vh-5rem)] max-w-lg flex-col justify-center gap-5 px-4 py-8">
      <div className="space-y-1 text-center">
        <h1 className="text-xl font-semibold text-foreground sm:text-2xl">{event.title}</h1>
        <p className="text-sm text-muted-foreground">{formatScheduleLine(event)}</p>
        <p data-testid="meeting-who-is-in" className="inline-flex items-center justify-center gap-1.5 text-sm text-muted-foreground">
          <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
          {whoIsInLabel(callState)}
        </p>
      </div>

      <LobbyPreviewCard media={media} />
      {media.micDenied && <MicDeniedInstructions onRetry={() => void media.retryMic()} />}
      {refusal && (
        <div role={typeof refusal === 'string' ? 'alert' : undefined} data-testid="meeting-refusal" className={cn('rounded-lg border px-4 py-3 text-center text-sm font-medium', typeof refusal === 'string' ? 'border-destructive/40 bg-destructive/10 text-destructive' : 'bg-card')}>
          {refusal}
        </div>
      )}

      <Button type="button" size="lg" className="min-h-12 w-full" disabled={joining} aria-busy={joining || undefined} onClick={onJoin} data-testid="meeting-join">
        {joining ? ROOM_CALL_COPY.joining : t`Join meeting`}
      </Button>

      <div className="flex items-center justify-center text-sm text-muted-foreground">
        <Link to={`/events/${event.slug}`} className="underline underline-offset-4"><Trans>Back to event</Trans></Link>
      </div>
    </div>
  );
}
