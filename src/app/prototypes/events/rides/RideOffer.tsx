/**
 * @file RideOffer.tsx
 * @description P1811: after registering for a hike that arranges rides in its chat, the one offer the person's own answers call
 * for: post my free seats, or that I need a ride. The text is written for them from two fields and stays theirs to change;
 * nothing is sent without the press. Posted or "Not now", it does not come back (kept on the server, so on every device).
 */
import { useContext, useEffect, useId, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
  const active = !!viewerId && copy.ridesInChat(event) && event.status !== 'cancelled' && !hasStarted(event);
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

export function RideOffer({ event, viewerId, secondary = false, className }: {
  event: EventWithHost;
  viewerId: string | null;
  /** The page already has its one primary button, so Post is the blue-bordered one. */
  secondary?: boolean;
  className?: string;
}) {
  const { offer, close } = useRideOffer(event, viewerId);
  if (!offer || !viewerId) return null;
  return <RideOfferCard key={offer.key} event={event} viewerId={viewerId} offer={offer} secondary={secondary} className={className} onClose={close} />;
}

function RideOfferCard({ event, viewerId, offer, secondary, className, onClose }: {
  event: EventWithHost; viewerId: string; offer: Offer; secondary: boolean; className?: string; onClose: () => void;
}) {
  const id = useId();
  const navigate = useNavigate();
  const chat = useContext(ChatContext);
  const stillHere = useStillHere();
  const [place, setPlace] = useState('');
  const [time, setTime] = useState('');
  /** The person's own text once they changed it: from then on the fields no longer write it, so they step aside. Post pressed
   *  with it empty sends nothing and brings the fields and their text back. */
  const [own, setOwn] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const driver = copy.asksTime(offer.kind);
  const text = own ?? copy.composeRidePost(offer.kind, offer.seats, place, time);

  const post = async () => {
    if (busy) return;
    // The page stayed open past the start: the offer is over, and the server would refuse it every time.
    if (hasStarted(event)) return onClose();
    if (!text.trim()) {
      // Only here, never on blur: the suggestion must not come back under a press already on its way to Post.
      setOwn(null);
      return setError(copy.RIDE_TEXT_EMPTY);
    }
    setBusy(true);
    setError(null);
    const here = stillHere();
    try {
      const conversationId = await postRideOffer(event.id, viewerId, text.trim());
      // A first-used chat is not in the shell's list yet. If this read fails, the chat page reads the list again itself.
      if (!chat?.chats.some((c) => c.conversationId === conversationId)) await chat?.refresh().catch(() => null);
      if (here()) navigate(chatPath(conversationId));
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
      {own === null && (
        <div className={cn('mt-3 grid gap-3', driver && 'sm:grid-cols-2')}>
          <div>
            <label htmlFor={`${id}-place`} className="mb-1 block text-sm font-medium">{driver ? copy.RIDE_PLACE_LABEL.drive : copy.RIDE_PLACE_LABEL.ride}</label>
            <Input id={`${id}-place`} className="h-10" maxLength={80} value={place} readOnly={busy} onChange={(e) => setPlace(e.target.value)} placeholder={copy.RIDE_PLACE_PLACEHOLDER} data-testid="ride-offer-place" />
          </div>
          {driver && (
            <div>
              <label htmlFor={`${id}-time`} className="mb-1 block text-sm font-medium">{copy.RIDE_TIME_LABEL}</label>
              <Input id={`${id}-time`} className="h-10" maxLength={40} value={time} readOnly={busy} onChange={(e) => setTime(e.target.value)} placeholder={copy.RIDE_TIME_PLACEHOLDER} data-testid="ride-offer-time" />
            </div>
          )}
        </div>
      )}
      <label htmlFor={`${id}-text`} className="mb-1 mt-3 block text-sm font-medium">{copy.RIDE_TEXT_LABEL}</label>
      <Textarea id={`${id}-text`} rows={3} maxLength={1000} value={text} readOnly={busy} onChange={(e) => setOwn(e.target.value)} data-testid="ride-offer-text" aria-describedby={error ? `${id}-error` : undefined} />
      {error && <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-red-600" data-testid="ride-offer-error">{error}</p>}
      {/* On a phone the two stack full width: side by side they do not fit next to the card's edges. */}
      <div className="mt-3 grid gap-1 sm:flex sm:items-center sm:gap-2">
        <Button variant={secondary ? 'outline' : 'default'} className="h-10" onClick={() => void post()} disabled={busy} data-testid="ride-offer-post">{copy.RIDE_POST_CTA}</Button>
        <Button variant="ghost" className="h-10 text-muted-foreground" onClick={() => void notNow()} disabled={busy} data-testid="ride-offer-not-now">{copy.RIDE_NOT_NOW}</Button>
      </div>
    </section>
  );
}
