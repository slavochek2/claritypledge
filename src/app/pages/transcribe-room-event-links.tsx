/**
 * @file transcribe-room-event-links.tsx
 * @description P1596 (founder, solo test 2026-11-02): an event's transcription page falls back to the event room and
 * says when the clean text comes, with a way to the table's chat. Other rooms keep the plain Back.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useReturnBarShown } from '@/app/components/calls/use-return-bar-shown';
import { CaptureChatLink } from '@/app/components/session/capture-chat-link';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { supabase } from '@/lib/supabase';
import { EVENT_TEXT_ARRIVES } from '@/app/components/session/capture-copy';
import { resolveEventChatPath } from '@/app/data/event-chat-path';

async function readEventSlug(eventId: string): Promise<string | null> {
  const { data, error } = await supabase.from('events').select('slug').eq('id', eventId).maybeSingle();
  return error ? null : ((data as { slug?: string } | null)?.slug ?? null);
}

/** Back returns where the person came from; with nothing behind them, an event's capture lands in the event room. */
function TopBack({ eventId, fallback }: { eventId: string | null; fallback: string }) {
  const [slug, setSlug] = useState<string | null>(null);
  useEffect(() => {
    if (!eventId) return setSlug(null);
    let live = true;
    void readEventSlug(eventId).then((s) => { if (live) setSlug(s); }, () => {});
    return () => { live = false; };
  }, [eventId]);
  return <FocusHeader inPlace arrowOnlyBelow360 fallback={slug ? `/events/${slug}/room` : fallback} />;
}

/** The chat's place is resolved on the tap: the table changes every round, and a failed read can be retried. */
function EventTextNote({ eventId }: { eventId: string }) {
  useLanguage();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  // One lookup at a time; leaving the page or changing event drops its answer, so it cannot pull the person away.
  const pending = useRef<object | null>(null);
  useEffect(() => () => { pending.current = null; }, [eventId]);
  const openChat = () => {
    if (pending.current) return;
    const mine = {};
    pending.current = mine;
    setFailed(false);
    const settle = (path: string | null) => {
      if (pending.current !== mine) return;
      pending.current = null;
      if (path) navigate(path);
      else setFailed(true);
    };
    void resolveEventChatPath(eventId).then(settle, () => settle(null));
  };
  return (
    <p className="mb-2 shrink-0 text-xs text-muted-foreground" data-testid="transcribe-event-note">
      <Trans>This is the live draft.</Trans> {EVENT_TEXT_ARRIVES}{' '}
      <button type="button" onClick={openChat} className="underline hover:text-foreground" data-testid="transcribe-open-chat">
        <Trans>Open the chat</Trans>
      </button>
      {failed && <span role="alert"> <Trans>The chat could not be opened. Try again.</Trans></span>}
    </p>
  );
}

/** Stopping swaps this page for its ended screen, and capture forgets the event: the note outlives it here. */
let lastEventCapture: string | null = null;

/** "Now what?" on the ended screen of an event's capture (founder, solo test 2026-11-02). */
export function EndedEventNote() {
  useLanguage();
  return lastEventCapture ? <p className="text-sm text-muted-foreground mb-6" data-testid="transcribe-ended-event-note">{EVENT_TEXT_ARRIVES}</p> : null;
}

/** The page's top: ONE row with its Back on the left and the page's actions on the right, and for a running event capture when the clean text comes. */
export function TranscribeRoomTop({ running, fallback, actions }: { running: boolean; fallback: string; actions?: ReactNode }) {
  useLanguage();
  const { eventId, roomId, conversationId } = useRoomCapture();
  const event = running ? eventId : null;
  lastEventCapture = event; // this page's room views only; a read-only or other room clears it
  // P1857 round 7, D103: during a call the "Return to call" bar is the one way back; the page's own Back shows only when that bar is not there
  const callBar = useReturnBarShown();
  return (
    <>
      <div className="mb-1 flex shrink-0 items-center gap-2" data-testid="transcribe-room-header">
        {!callBar && (
          <div className="min-w-0 shrink [&>button]:mb-0" data-testid="transcribe-top-back">
            <TopBack eventId={event} fallback={fallback} />
          </div>
        )}
        {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {running && <CaptureChatLink roomId={roomId} conversationId={conversationId} className="mb-2 shrink-0 text-sm" />}
      {event && <EventTextNote eventId={event} />}
    </>
  );
}
