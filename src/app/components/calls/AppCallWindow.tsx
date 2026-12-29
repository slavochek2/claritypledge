/**
 * @file AppCallWindow.tsx
 * @description P1910: the call in the Android app's small floating window (Android's picture-in-picture shrinks the whole
 * app, so the page draws what the window shows). One picture: someone else's shared screen, else one other person, else the
 * line that says why nobody is there; and the signs that you or they are muted and that something is transcribed or recorded.
 * No buttons: Android draws its own over it.
 *
 * It is drawn over the page. Everything else stays mounted and keeps its state, and is not drawn meanwhile
 * (`content-visibility`), so the engine pauses the pictures nobody sees and the page is as it was on the way back.
 * It adds no track and attaches only what this page already receives (P1796).
 */
import { useLanguage } from '@/i18n/use-language';
import { useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MicOff, TriangleAlert } from 'lucide-react';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { useCaptureStatus } from '@/app/components/session/capture-status';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { getStoreAppInfo } from '@/lib/store-app';
import type { CallTile } from '@/lib/calls/call-config';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { cn } from '@/lib/utils';
import { appCanFloatCalls, tellAppCallMayFloat, useAppFloating, watchAppFloating } from '@/lib/store-app-call-view';
import { ALONE_COPY } from './alone-question-copy';
import { useAloneQuestion } from './alone-question-store';
import { appCallWindow, type AppCallWindow as Shown } from './app-call-window-model';
import { screenModel } from './call-screen-model';
import { CallWave } from './CallWave';
import { TrackVideo } from './CallVideo';
import { EMPTY_SPEAKER_MEMORY, rememberSpeakers } from './floating-window-model';
import { MutedMark } from './MutedMark';
import { recordingShown } from './recording-actions';
import { RECORDING_COPY } from './recording-copy';
import { useCameraOffWhileAway } from './use-camera-off-while-away';

const REST_NOT_DRAWN = 'body > :not([data-app-call-window]):not(audio) { content-visibility: hidden !important; }';

function Person({ tile, author }: { tile: CallTile; author?: ChatAuthor }) {
  if (tile.video) return <TrackVideo track={tile.video} />;
  return (
    <span data-testid="app-call-window-person" className="flex h-full items-center justify-center">
      <PersonAvatar person={{ name: author?.name ?? tile.name, avatarUrl: author?.avatarUrl ?? null, avatarColor: author?.avatarColor ?? undefined, hasPledged: author?.hasPledged ?? false }} size="lg" />
    </span>
  );
}

/** P1909's rule: nobody is muted, transcribed or recorded without a sign of it. The same marks as on the call screen. */
function Marks({ ctx, person }: { ctx: CallContextValue; person: CallTile | null }) {
  useLanguage();
  const { barVisible } = useRoomCapture();
  const { warn } = useCaptureStatus();
  const muted = ctx.call.muted || ctx.call.tiles.some((t) => t.isLocal && t.micMuted);
  const runs = barVisible || Boolean(ctx.live) || recordingShown(ctx.recording);
  return (
    <>
      <div className="absolute inset-x-1 top-1 flex items-start justify-between gap-1">
        {muted && <span role="img" data-testid="app-call-window-own-muted" aria-label={ROOM_CALL_COPY.mutedMark} className="rounded-md bg-black/55 p-1"><MicOff size={14} aria-hidden="true" /></span>}
        {runs && <span role="img" aria-label={RECORDING_COPY.callActivity} className={cn('ml-auto flex items-center gap-1 rounded-full px-1.5 py-1', barVisible && warn ? 'bg-blue-600' : 'bg-black/40')}>{barVisible && warn && <TriangleAlert size={12} aria-hidden="true" />}<CallWave moving testId="app-call-window-wave" /></span>}
      </div>
      {person?.micMuted && <span className="absolute bottom-1 left-1 flex"><MutedMark label={ROOM_CALL_COPY.mutedMark} /></span>}
    </>
  );
}

function Small({ ctx, shown }: { ctx: CallContextValue; shown: Shown }) {
  useLanguage();
  const chat = useContext(ChatContext);
  const { share, person } = shown;
  // The page's own scroll position does not survive its content not being laid out (every inner list keeps its own), so it is
  // read while rendering: once this is in the document it is gone.
  const [scrolled] = useState(() => window.scrollY);
  useEffect(() => () => { requestAnimationFrame(() => window.scrollTo(0, scrolled)); }, [scrolled]);
  // The call can be over already: Android takes a moment to close the window, and the page must not show through meanwhile.
  // P1965: the open question replaces every line of an empty call; the person answers it back in the app.
  const asked = useAloneQuestion() !== null;
  const alone = asked ? ALONE_COPY.tapToReturn : screenModel(ctx, chat?.chats ?? [], Date.now())?.message ?? (shown.mayFloat ? CALL_SCREEN_COPY.waitingForOthers : '');
  return createPortal(
    <div data-app-call-window data-testid="app-call-window" className="fixed inset-0 z-[2147483647] overflow-hidden bg-neutral-900 text-white">
      <style>{REST_NOT_DRAWN}</style>
      {share?.video
        ? <TrackVideo track={share.video} className="object-contain" />
        : person
          ? <Person key={person.identity} tile={person} author={chat?.authors?.[person.identity]} />
          : <p data-testid="app-call-window-alone" className="flex h-full items-center justify-center px-2 text-center text-xs text-white/80">{alone}</p>}
      <Marks ctx={ctx} person={share ? null : person} />
    </div>,
    document.body,
  );
}

function InApp({ ctx }: { ctx: CallContextValue }) {
  const { call } = ctx;
  const floating = useAppFloating();
  const memory = useRef(EMPTY_SPEAKER_MEMORY);
  memory.current = rememberSpeakers(memory.current, call.tiles, Date.now());
  const shown = appCallWindow(call, memory.current, floating);
  const { mayFloat } = shown;
  const wide = shown.share !== null;
  useCameraOffWhileAway(call);
  useEffect(() => watchAppFloating(), []);
  useEffect(() => {
    if (!mayFloat) return;
    void tellAppCallMayFloat(true, wide);
  }, [mayFloat, wide]);
  // Its own effect, so a change of shape is one message and not a "no" followed by a "yes".
  useEffect(() => {
    if (!mayFloat) return;
    return () => { void tellAppCallMayFloat(false, false); };
  }, [mayFloat]);
  return floating && appCanFloatCalls() ? <Small ctx={ctx} shown={shown} /> : null;
}

/** Mounted once, screen open or minimised; nothing outside the Android app. */
export function AppCallWindow() {
  const ctx = useRoomCall();
  if (!ctx || getStoreAppInfo()?.shell !== 'capacitor') return null;
  return <InApp ctx={ctx} />;
}
