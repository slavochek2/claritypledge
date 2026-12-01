/**
 * @file MeetingRoomViews.tsx
 * @description P1746 — Presentational views for EventMeetingRoom: status cards, inline prep,
 * pre-join lobby, paged video stage with pinned-pair slot, and active meeting layout.
 */
import { Suspense, lazy, useContext, useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ChevronLeft, ChevronRight, MessageSquare, Mic, MicOff, PhoneOff, Users, Video, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useAuth } from '@/auth';
import type { EventWithHost } from '@/app/types';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import type { ChatCall } from '@/app/data/chat-calls';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { CallTileView } from '@/app/components/calls/call-tile';
import { StreamVideo } from '@/app/components/calls/CallVideo';
import { CallNotices } from '@/app/components/calls/CallNotices';
import { CallPanelFailed, CallPanelWait, CallPartBoundary } from '@/app/components/calls/call-part-boundary';
import { NarrowColumn } from '@/app/components/shared/presentational/narrow-column';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { offersPreparation } from '../series-recipes';
import { usePrepState } from '../prep/use-prep-state';
import { DESKTOP_PAGE_SIZE, MOBILE_PAGE_SIZE, formatScheduleLine, type LocalMediaState } from './meeting-room-model';

const ConversationPane = lazy(() => import('@/app/pages/chat/ConversationPane').then((m) => ({ default: m.ConversationPane })));
const PrepFlow = lazy(() => import('../prep/EventPrepPage').then((m) => ({ default: m.PrepFlow })));
const SWIPE_THRESHOLD_PX = 40;

export function MicDeniedInstructions({ onRetry, inMeeting }: { onRetry?: () => void; inMeeting?: boolean }) {
  return (
    <div
      role="status"
      data-testid="meeting-mic-instructions"
      className="rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-left text-sm text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-100"
    >
      <p className="font-medium">
        {inMeeting ? 'You joined muted because your microphone is blocked or unavailable.' : 'Microphone unavailable — you will join muted.'}
      </p>
      <p className="mt-1 text-xs opacity-90">
        To turn on your microphone: open your browser&apos;s site settings (click the lock or settings icon in the address bar), allow Microphone access, then try again.
      </p>
      {onRetry && (
        <Button type="button" variant="outline" size="sm" className="mt-2 min-h-9" onClick={onRetry} data-testid="meeting-mic-retry">
          Try microphone again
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
  return (
    <div data-testid={testId} className="mx-auto flex min-h-[calc(100vh-5rem)] max-w-md flex-col items-center justify-center gap-4 px-4 py-10 text-center">
      <h1 className="text-xl font-semibold text-foreground sm:text-2xl">{event.title}</h1>
      <p className="text-sm text-muted-foreground">{formatScheduleLine(event)}</p>
      <p className="text-base font-medium text-foreground">{message}</p>
      {detail && <p className="text-sm text-muted-foreground">{detail}</p>}
      <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
        <Button asChild variant="outline" className="min-h-11" data-testid="meeting-chat-link">
          <Link to={chatHref}>Open event chat</Link>
        </Button>
        {action}
      </div>
      <Link to={`/events/${event.slug}`} className="text-sm text-muted-foreground underline underline-offset-4">
        Back to event
      </Link>
    </div>
  );
}

export function InlineMeetingPrep({ event, onBack }: { event: EventWithHost; onBack: () => void }) {
  const { user, session } = useAuth();
  const viewerId = session?.user?.id ?? user?.id;
  const hasPrep = offersPreparation(event);
  const state = usePrepState(hasPrep ? event : null, viewerId);

  return (
    <div data-testid="meeting-inline-prep" className="mx-auto max-w-3xl px-4 py-6">
      <div className="mb-4 flex items-center justify-between border-b pb-3">
        <Button type="button" variant="ghost" className="min-h-10 gap-1.5" onClick={onBack} data-testid="meeting-prep-back">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to meeting room
        </Button>
      </div>
      {hasPrep && viewerId ? (
        state.loading ? (
          <Skeleton className="h-40 w-full rounded-xl" />
        ) : state.error ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Could not load preparation right now.</p>
        ) : (
          <Suspense fallback={<Skeleton className="h-40 w-full rounded-xl" />}>
            <PrepFlow event={event} groupChatUrl={null} state={state} viewerId={viewerId} room={{ onStep: onBack, active: true, headSlot: null }} />
          </Suspense>
        )
      ) : (
        <div className="space-y-4 py-8 text-center">
          <h2 className="text-lg font-semibold">Prepare for {event.title}</h2>
          <p className="text-sm text-muted-foreground">Review the Clarity process before joining the meeting.</p>
          <div className="flex justify-center gap-3">
            <Button asChild variant="outline" className="min-h-11">
              <Link to="/prepare">Open preparation guide</Link>
            </Button>
            <Button type="button" className="min-h-11" onClick={onBack}>
              Return to meeting room
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function MeetingChatSlot({ conversationId, eventTitle }: { conversationId: string | null; eventTitle: string }) {
  const chatCtx = useContext(ChatContext);
  if (!conversationId || !chatCtx) {
    return (
      <div data-testid="meeting-chat-fallback" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
        <p>Event chat for {eventTitle}</p>
        <Button asChild variant="outline" className="min-h-10">
          <Link to={conversationId ? `/chats/c/${conversationId}` : '/chats'}>Open event chat</Link>
        </Button>
      </div>
    );
  }
  return (
    <CallPartBoundary key={conversationId} part="meeting-chat" fallback={<CallPanelFailed text={CALL_SCREEN_COPY.chatNotLoaded} />}>
      <Suspense fallback={<CallPanelWait label={CALL_SCREEN_COPY.chatLoading} slowText={CALL_SCREEN_COPY.chatSlow} />}>
        <NarrowColumn.Provider value>
          <ConversationPane conversationId={conversationId} highlightId={null} paneVisible embedded />
        </NarrowColumn.Provider>
      </Suspense>
    </CallPartBoundary>
  );
}

function splitPinnedTiles(tiles: CallTile[], pinnedIds?: string[]): { pinnedTiles: CallTile[]; gridTiles: CallTile[] } {
  const pinnedSet = new Set(pinnedIds ?? []);
  if (pinnedSet.size === 0) return { pinnedTiles: [], gridTiles: tiles };
  const byId = new Map(tiles.map((t) => [t.identity, t]));
  const pinnedTiles = (pinnedIds ?? []).map((id) => byId.get(id)).filter((t): t is CallTile => !!t);
  return { pinnedTiles, gridTiles: tiles.filter((t) => !pinnedSet.has(t.identity)) };
}

function MeetingStage({
  tiles,
  pinnedParticipantIds,
  isDesktop,
}: {
  tiles: CallTile[];
  pinnedParticipantIds?: string[];
  isDesktop: boolean;
}) {
  const [page, setPage] = useState(0);
  const touchStartX = useRef<number | null>(null);
  const { pinnedTiles, gridTiles } = useMemo(() => splitPinnedTiles(tiles, pinnedParticipantIds), [tiles, pinnedParticipantIds]);
  const pageSize = isDesktop ? DESKTOP_PAGE_SIZE : MOBILE_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(gridTiles.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  const visibleTiles = gridTiles.slice(safePage * pageSize, (safePage + 1) * pageSize);
  const gridCols = visibleTiles.length === 1 ? 'grid-cols-1' : isDesktop && visibleTiles.length > 4 ? 'grid-cols-3' : 'grid-cols-2';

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
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {pinnedTiles.length > 0 && (
        <section data-testid="meeting-pinned-pair" aria-label="Pinned participants" className={cn('grid gap-3', pinnedTiles.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1')}>
          {pinnedTiles.map((tile) => (
            <div key={tile.identity} data-testid="meeting-pinned-tile" className="min-h-[12rem] lg:min-h-[16rem]">
              <CallTileView tile={tile} speakingLabel={ROOM_CALL_COPY.speaking} mutedLabel={ROOM_CALL_COPY.mutedMark} />
            </div>
          ))}
        </section>
      )}
      {visibleTiles.length > 0 && (
        <div data-testid="meeting-tile-grid" className={cn('grid content-center gap-2', gridCols)}>
          {visibleTiles.map((tile) => (
            <CallTileView key={tile.identity} tile={tile} speakingLabel={ROOM_CALL_COPY.speaking} mutedLabel={ROOM_CALL_COPY.mutedMark} />
          ))}
        </div>
      )}
      {totalPages > 1 && (
        <nav data-testid="meeting-pagination" aria-label="Participant pages" className="mt-auto flex items-center justify-center gap-3 pt-2">
          <Button type="button" variant="outline" size="sm" className="min-h-10" disabled={safePage === 0} onClick={() => setPage((p) => Math.max(0, p - 1))} data-testid="meeting-page-prev">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Previous
          </Button>
          <span data-testid="meeting-page-indicator" className="text-xs font-medium tabular-nums text-white/80">
            Page {safePage + 1} of {totalPages}
          </span>
          <Button type="button" variant="outline" size="sm" className="min-h-10" disabled={safePage >= totalPages - 1} onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))} data-testid="meeting-page-next">
            Next
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </Button>
        </nav>
      )}
    </div>
  );
}

function MeetingControlsBar({
  call,
  micDenied,
  onRetryMic,
  onLeave,
}: {
  call: UseCall;
  micDenied: boolean;
  onRetryMic: () => void;
  onLeave: () => void;
}) {
  const muted = call.muted || micDenied;
  const leaving = call.status === 'leaving';
  return (
    <footer className="flex shrink-0 flex-col gap-2 border-t border-white/10 px-4 py-3">
      {micDenied && <MicDeniedInstructions inMeeting onRetry={onRetryMic} />}
      <CallNotices call={call} />
      <div className="flex items-center justify-center gap-3">
        <Button type="button" variant={muted ? 'destructive' : 'secondary'} className="min-h-11 gap-2" data-testid="meeting-mute" onClick={() => (micDenied ? onRetryMic() : void call.toggleMute())}>
          {muted ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
          {muted ? ROOM_CALL_COPY.unmute : ROOM_CALL_COPY.mute}
        </Button>
        <Button type="button" variant={call.cameraOn ? 'secondary' : 'outline'} className="min-h-11 gap-2" disabled={call.cameraPending} data-testid="meeting-camera" onClick={() => void call.toggleCamera()}>
          {call.cameraOn ? <Video className="h-4 w-4" aria-hidden="true" /> : <VideoOff className="h-4 w-4" aria-hidden="true" />}
          {call.cameraOn ? ROOM_CALL_COPY.turnCameraOff : ROOM_CALL_COPY.turnCameraOn}
        </Button>
        <Button type="button" variant="destructive" className="min-h-11 gap-2" disabled={leaving} data-testid="meeting-leave" onClick={onLeave}>
          <PhoneOff className="h-4 w-4" aria-hidden="true" />
          {ROOM_CALL_COPY.leave}
        </Button>
      </div>
    </footer>
  );
}

function MobileMeetingTabs({ tab, onChange }: { tab: 'meeting' | 'chat'; onChange: (t: 'meeting' | 'chat') => void }) {
  return (
    <div role="tablist" data-testid="meeting-mobile-tabs" className="flex shrink-0 border-b border-white/10">
      <button type="button" role="tab" aria-selected={tab === 'meeting'} data-testid="meeting-tab-video" onClick={() => onChange('meeting')} className={cn('flex-1 py-2.5 text-sm font-medium', tab === 'meeting' ? 'border-b-2 border-blue-400 text-white' : 'text-white/70')}>
        Meeting
      </button>
      <button type="button" role="tab" aria-selected={tab === 'chat'} data-testid="meeting-tab-chat" onClick={() => onChange('chat')} className={cn('flex-1 py-2.5 text-sm font-medium', tab === 'chat' ? 'border-b-2 border-blue-400 text-white' : 'text-white/70')}>
        Chat
      </button>
    </div>
  );
}

export function MeetingActiveView({
  event,
  call,
  conversationId,
  isDesktop,
  pinnedParticipantIds,
  micDenied,
  onRetryMic,
  onLeave,
}: {
  event: EventWithHost;
  call: UseCall;
  conversationId: string | null;
  isDesktop: boolean;
  pinnedParticipantIds?: string[];
  micDenied: boolean;
  onRetryMic: () => void;
  onLeave: () => void;
}) {
  const [chatOpen, setChatOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState<'meeting' | 'chat'>('meeting');
  const subtitle = call.status === 'reconnecting' ? ROOM_CALL_COPY.reconnecting : `${call.tiles.length} in the meeting`;

  return (
    <div data-testid="meeting-active" className="flex h-[calc(100vh-4rem)] flex-col bg-neutral-900 text-white lg:h-[calc(100vh-5rem)]">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold">{event.title}</h1>
          <p className="text-xs text-white/70">{subtitle}</p>
        </div>
        {isDesktop && (
          <Button type="button" variant="ghost" size="sm" className="min-h-10 gap-1.5 text-white hover:bg-white/10" onClick={() => setChatOpen((o) => !o)} data-testid="meeting-chat-toggle">
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
            {chatOpen ? 'Hide chat' : 'Chat'}
          </Button>
        )}
      </header>

      {!isDesktop && <MobileMeetingTabs tab={mobileTab} onChange={setMobileTab} />}

      <div className="flex min-h-0 flex-1">
        {(isDesktop || mobileTab === 'meeting') && (
          <main className="flex min-w-0 flex-1 flex-col">
            <MeetingStage tiles={call.tiles} pinnedParticipantIds={pinnedParticipantIds} isDesktop={isDesktop} />
          </main>
        )}
        {isDesktop && chatOpen && (
          <aside data-testid="meeting-chat-panel" aria-label="Event chat" className="flex w-[360px] shrink-0 flex-col border-l border-white/10 bg-background text-foreground xl:w-[420px]">
            <MeetingChatSlot conversationId={conversationId} eventTitle={event.title} />
          </aside>
        )}
        {!isDesktop && mobileTab === 'chat' && (
          <div data-testid="meeting-chat-tab-panel" className="flex min-w-0 flex-1 flex-col bg-background text-foreground">
            <MeetingChatSlot conversationId={conversationId} eventTitle={event.title} />
          </div>
        )}
      </div>

      <MeetingControlsBar call={call} micDenied={micDenied} onRetryMic={onRetryMic} onLeave={onLeave} />
    </div>
  );
}

function LobbyPreviewCard({ media }: { media: LocalMediaState }) {
  const muted = media.micMuted || media.micDenied;
  return (
    <div className="overflow-hidden rounded-xl border bg-muted">
      <div className="relative flex aspect-video w-full items-center justify-center bg-neutral-900 text-white">
        {media.previewStream && media.cameraOn ? (
          <StreamVideo stream={media.previewStream} />
        ) : (
          <div className="flex flex-col items-center gap-2 text-sm text-white/75" data-testid="meeting-camera-off">
            <VideoOff className="h-8 w-8" aria-hidden="true" />
            <span>{media.cameraDenied ? 'Camera unavailable — you can join with camera off' : 'Camera is off'}</span>
          </div>
        )}
      </div>
      <div className="flex items-center justify-center gap-3 p-3">
        <Button type="button" variant={muted ? 'destructive' : 'outline'} size="sm" className="min-h-10 gap-1.5" onClick={media.toggleMic} data-testid="lobby-mic-toggle">
          {muted ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
          {muted ? 'Muted' : 'Mic on'}
        </Button>
        <Button type="button" variant="outline" size="sm" className="min-h-10 gap-1.5" onClick={() => void media.toggleCamera()} data-testid="lobby-camera-toggle">
          {media.cameraOn ? <Video className="h-4 w-4" aria-hidden="true" /> : <VideoOff className="h-4 w-4" aria-hidden="true" />}
          {media.cameraOn ? 'Camera on' : 'Camera off'}
        </Button>
      </div>
    </div>
  );
}

function whoIsInLabel(callState: ChatCall | null): string {
  if (callState?.people && callState.people > 0) {
    return `${callState.people} ${callState.people === 1 ? 'person' : 'people'} in the meeting`;
  }
  return callState ? 'Meeting is open' : 'No one has joined yet — you will open the meeting when you join.';
}

export function MeetingLobbyView({
  event,
  callState,
  media,
  joining,
  refusalText,
  onJoin,
  onPrepare,
  chatHref,
}: {
  event: EventWithHost;
  callState: ChatCall | null;
  media: LocalMediaState;
  joining: boolean;
  refusalText: string | null;
  onJoin: () => void;
  onPrepare: () => void;
  chatHref: string;
}) {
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
      {refusalText && (
        <p role="alert" data-testid="meeting-refusal" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-center text-sm font-medium text-destructive">
          {refusalText}
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button type="button" size="lg" className="min-h-12 flex-1" disabled={joining} aria-busy={joining || undefined} onClick={onJoin} data-testid="meeting-join">
          {joining ? ROOM_CALL_COPY.joining : 'Join meeting'}
        </Button>
        <Button type="button" variant="outline" size="lg" className="min-h-12 flex-1" onClick={onPrepare} data-testid="meeting-prepare-first">
          Prepare first
        </Button>
      </div>

      <div className="flex items-center justify-center gap-4 text-sm text-muted-foreground">
        <Link to={chatHref} className="underline underline-offset-4">Open event chat</Link>
        <Link to={`/events/${event.slug}`} className="underline underline-offset-4">Back to event</Link>
      </div>
    </div>
  );
}
