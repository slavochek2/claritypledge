/**
 * @file RideOffer.tsx
 * @description P1811: after registering for a hike that arranges rides in its event chat, the one offer the person's own answers
 * call for: offer my free seats, or find a ride. One empty text box (never prefilled); nothing is sent without the press, and an
 * empty text is not sent. Posted or "Not now", it does not come back (kept on the server, so on every device).
 */
import { useContext, useEffect, useId, useRef, useState } from 'react';
import { useChatNavigate } from '@/app/pages/chat/chat-hooks';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { EventWithHost } from '@/app/types';
import { whenVisible } from '../when-visible';
import { dismissRideOffer, getMyRideAnswers, postRideOffer } from '@/app/data/ride-offer-service';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { chatPath } from '@/app/pages/chat/chat-view-model';
import { useReconnectKey } from '@/app/hooks/use-reconnect-key';
import * as copy from './ride-offer';
import { useStillHere } from './use-still-here';

const hasStarted = (event: EventWithHost) => Date.now() >= new Date(event.datetime).getTime();

type Offer = { key: string; kind: copy.RideOfferKind; seats: number };

/** The offer this person still has for this event, or null. A failed read shows no offer (it is extra, never in the way) and is
 *  made again when the connection comes back. */
function useRideOffer(event: EventWithHost, viewerId: string | null) {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [failed, setFailed] = useState(false);
  const reconnectKey = useReconnectKey(failed);
  const key = `${event.id}:${viewerId}`;
  const active = !!viewerId && copy.ridesOn(event) && event.status !== 'cancelled' && !hasStarted(event);
  useEffect(() => {
    if (!active || !viewerId) return;
    let current = true;
    const cancel = whenVisible(() => {
      getMyRideAnswers(event.id, viewerId)
        .then((a) => {
          const kind = a && a.rideOffer === null ? copy.rideOfferKind(a) : null;
          if (!current) return;
          setOffer(a && kind ? { key, kind, seats: a.freeSeats ?? 0 } : null);
          setFailed(false);
        })
        .catch(() => { if (current) setFailed(true); });
    });
    return () => { current = false; cancel(); };
  }, [active, event.id, viewerId, key, reconnectKey]);
  return { offer: active && offer?.key === key ? offer : null, close: () => setOffer(null) };
}

export function RideOffer({ event, viewerId, secondary = false, className, onVisibleChange }: {
  event: EventWithHost;
  viewerId: string | null;
  /** The page already has its one primary button, so Post is the blue-bordered one. */
  secondary?: boolean;
  className?: string;
  /** Told when the card appears or goes away, so a screen can hold its own timers while someone is typing. */
  onVisibleChange?: (visible: boolean) => void;
}) {
  const { offer, close } = useRideOffer(event, viewerId);
  const visible = !!offer && !!viewerId;
  useEffect(() => {
    onVisibleChange?.(visible);
    return () => onVisibleChange?.(false);
  }, [visible, onVisibleChange]);
  if (!offer || !viewerId) return null;
  return <RideOfferCard key={offer.key} event={event} viewerId={viewerId} offer={offer} secondary={secondary} className={className} onClose={close} />;
}

function RideOfferCard({ event, viewerId, offer, secondary, className, onClose }: {
  event: EventWithHost; viewerId: string; offer: Offer; secondary: boolean; className?: string; onClose: () => void;
}) {
  const id = useId();
  const go = useChatNavigate();
  const chat = useContext(ChatContext);
  const stillHere = useStillHere();
  const [text, setText] = useState('');
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const post = async () => {
    if (busy) return;
    // The page stayed open past the start: the offer is over, and the server would refuse it every time.
    if (hasStarted(event)) return onClose();
    if (!text.trim()) {
      setError(copy.RIDE_TEXT_EMPTY);
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const here = stillHere();
    try {
      const conversationId = await postRideOffer(event.id, viewerId, copy.composeRidePost(offer.kind, offer.seats, text));
      // A first-used chat is not in the shell's list yet. If this read fails, the chat page reads the list again itself.
      if (!chat?.chats.some((c) => c.conversationId === conversationId)) await chat?.refresh().catch(() => null);
      if (here()) go(chatPath(conversationId), 'follow'); // Back returns to this page
    } catch {
      setBusy(false);
      setError(copy.RIDE_POST_FAILED);
    }
  };
  const notNow = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await dismissRideOffer(event.id, viewerId);
      onClose();
    } catch {
      setBusy(false);
      setError(copy.RIDE_DISMISS_FAILED);
    }
  };

  return (
    <section className={cn('rounded-lg border border-border bg-card p-4 text-left', className)} aria-labelledby={`${id}-title`} data-testid="ride-offer">
      <h2 id={`${id}-title`} className="text-base font-semibold text-foreground" data-testid="ride-offer-title">{copy.RIDE_OFFER_TITLE[offer.kind]}</h2>
      <label htmlFor={`${id}-text`} className="sr-only">{copy.RIDE_TEXT_LABEL}</label>
      <p className="mt-3 text-xs text-muted-foreground" data-testid="ride-offer-preview">{copy.ridePostPreview(offer.kind, offer.seats)}</p>
      <Textarea className="mt-1" ref={textRef} id={`${id}-text`} rows={3} maxLength={1000} value={text} readOnly={busy} onChange={(e) => { setText(e.target.value); if (error === copy.RIDE_TEXT_EMPTY) setError(null); }} placeholder={copy.RIDE_PLACEHOLDER[offer.kind]} data-testid="ride-offer-text" aria-describedby={error ? `${id}-error` : undefined} />
      {error && <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-red-600" data-testid="ride-offer-error">{error}</p>}
      {/* On a phone the two stack full width: side by side they do not fit next to the card's edges. */}
      <div className="mt-3 grid gap-1 sm:flex sm:items-center sm:gap-2">
        <Button variant={secondary ? 'outline' : 'default'} className="h-10" onClick={() => void post()} disabled={busy} data-testid="ride-offer-post">{copy.RIDE_POST_CTA[offer.kind]}</Button>
        <Button variant="ghost" className="h-10 text-muted-foreground" onClick={() => void notNow()} disabled={busy} data-testid="ride-offer-not-now">{copy.RIDE_NOT_NOW}</Button>
      </div>
    </section>
  );
}
