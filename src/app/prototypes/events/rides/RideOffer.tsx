/**
 * @file RideOffer.tsx
 * @description P1811: after registering for a hike that arranges rides in its event chat, the one offer the person's own answers
 * call for: offer my free seats, or find a ride. One text box that starts with what the answers already say, for the person
 * to change; exactly that text is sent, never without the press, and never empty. On the confirmation (P1855) it is the one step on the page until then. Posted or "Not now", it does not come back (kept on the server, so on every device).
 */
import { isSameLine } from '@/i18n/copy';
import { useLanguage } from '@/i18n/use-language';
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
import { withDeadline } from '@/lib/with-deadline';
import * as copy from './ride-offer';
import { useStillHere } from './use-still-here';

const hasStarted = (event: EventWithHost) => Date.now() >= new Date(event.datetime).getTime();

/** No answer by then counts as a failed read. The confirmation (`once`) holds the preparation back for it, so it waits less. */
const RIDE_READ_DEADLINE_MS = 8000;
const RIDE_STEP_READ_DEADLINE_MS = 4000;
/** A post or "Not now" with no answer by then counts as failed. Trying again is safe: the server posts once. */
const RIDE_WRITE_DEADLINE_MS = 15_000;

type Offer = { key: string; kind: copy.RideOfferKind; seats: number };

export type RideStep = 'reading' | 'open' | 'posted' | 'none';
interface RideRead { key: string; offer: Offer | null; posted: boolean }

/**
 * The offer this person still has for this event, and where the ride stands. A read that failed, or gave no answer in time, shows
 * no offer (it is extra, never in the way) and is made again when the connection comes back, unless `once`: the confirmation has
 * then moved on to the preparation, and nothing takes that away from under a tap.
 */
export function useRideOffer(event: EventWithHost, viewerId: string | null, { once = false, viewerPending = false } = {}) {
  const key = `${event.id}:${viewerId}`;
  const [read, setRead] = useState<RideRead | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const failed = failedKey === key;
  const reconnectKey = useReconnectKey(failed && !once);
  const rides = copy.ridesOn(event) && event.status !== 'cancelled' && !hasStarted(event);
  const active = !!viewerId && rides;
  useEffect(() => {
    if (!active || !viewerId) return;
    let current = true;
    const cancel = whenVisible(() => {
      withDeadline(getMyRideAnswers(event.id, viewerId), once ? RIDE_STEP_READ_DEADLINE_MS : RIDE_READ_DEADLINE_MS, 'the ride answers')
        .then((a) => {
          if (!current) return;
          const kind = a && a.rideOffer === null ? copy.rideOfferKind(a) : null;
          setRead({ key, offer: a && kind ? { key, kind, seats: a.freeSeats ?? 0 } : null, posted: a?.rideOffer === 'posted' });
          setFailedKey(null);
        })
        .catch(() => { if (current) setFailedKey(key); });
    });
    return () => { current = false; cancel(); };
  }, [active, event.id, viewerId, key, once, reconnectKey]);
  const now = active && read?.key === key ? read : null;
  const step: RideStep = now ? (now.offer ? 'open' : now.posted ? 'posted' : 'none')
    : active ? (failed ? 'none' : 'reading')
    : rides && viewerPending ? 'reading' : 'none';
  return { offer: now?.offer ?? null, step, end: (posted: boolean) => setRead({ key, offer: null, posted }) };
}

/** The event page's ride card: posting opens the chat. */
export function RideOffer({ event, viewerId, className }: { event: EventWithHost; viewerId: string | null; className?: string }) {
  useLanguage();
  const { offer, end } = useRideOffer(event, viewerId);
  if (!offer || !viewerId) return null;
  return <RideOfferCard key={offer.key} event={event} viewerId={viewerId} offer={offer} className={className} onEnd={end} />;
}

export function RideOfferCard({ event, viewerId, offer, className, stay = false, secondary = false, onEnd }: {
  event: EventWithHost; viewerId: string; offer: Offer; className?: string;
  /** P1855: posting keeps the person on this page (the confirmation, where the preparation comes next). */
  stay?: boolean;
  /** The page's main button is another one (Join the room). */
  secondary?: boolean;
  /** The offer is over: posted, or not (put off, or the hike has started). */
  onEnd: (posted: boolean) => void;
}) {
  useLanguage();
  const id = useId();
  const go = useChatNavigate();
  const chat = useContext(ChatContext);
  const stillHere = useStillHere();
  const [text, setText] = useState(() => copy.rideDraft(offer.kind, offer.seats));
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const post = async () => {
    if (busy) return;
    // The page stayed open past the start: the offer is over, and the server would refuse it every time.
    if (hasStarted(event)) return onEnd(false);
    if (!text.trim()) {
      setError(copy.RIDE_TEXT_EMPTY);
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    const here = stillHere();
    try {
      const conversationId = await withDeadline(postRideOffer(event.id, viewerId, text.trim()), RIDE_WRITE_DEADLINE_MS, 'the ride post');
      if (stay) return onEnd(true);
      // A first-used chat is not in the shell's list yet. If this read fails, the chat page reads the list again itself.
      if (!chat?.chats.some((c) => c.conversationId === conversationId)) await chat?.refresh().catch(() => null);
      if (here()) go(chatPath(conversationId), 'follow'); // Back returns to this page
    } catch {
      // Only the answer may be lost. The server posts once, so a retry with a changed text would say "posted" and drop the change.
      if (stay && await withDeadline(getMyRideAnswers(event.id, viewerId), RIDE_STEP_READ_DEADLINE_MS, 'the ride answers').then((a) => a?.rideOffer === 'posted', () => false)) return onEnd(true);
      setBusy(false);
      setError(copy.RIDE_POST_FAILED);
    }
  };
  const notNow = async () => {
    if (busy) return;
    if (stay) {
      // The preparation waits for this answer, so saving it never holds the person up. Unsaved, the offer is there next time.
      dismissRideOffer(event.id, viewerId).catch(() => undefined);
      return onEnd(false);
    }
    setBusy(true);
    setError(null);
    try {
      await withDeadline(dismissRideOffer(event.id, viewerId), RIDE_WRITE_DEADLINE_MS, 'the ride answer');
      onEnd(false);
    } catch {
      setBusy(false);
      setError(copy.RIDE_DISMISS_FAILED);
    }
  };

  return (
    <section className={cn('rounded-lg border border-border bg-card p-4 text-left', className)} aria-labelledby={`${id}-title`} data-testid="ride-offer">
      <h2 id={`${id}-title`} className="text-base font-semibold text-foreground" data-testid="ride-offer-title">{copy.RIDE_OFFER_TITLE[offer.kind]}</h2>
      <label htmlFor={`${id}-text`} className="mt-3 block text-sm text-muted-foreground">{copy.RIDE_QUESTION[offer.kind]}</label>
      <Textarea className="mt-1" ref={textRef} id={`${id}-text`} rows={4} maxLength={1000} value={text} readOnly={busy} onChange={(e) => { setText(e.target.value); if (isSameLine(error, copy.RIDE_TEXT_EMPTY)) setError(null); }} data-testid="ride-offer-text" aria-describedby={error ? `${id}-error` : undefined} />
      {error && <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-red-600" data-testid="ride-offer-error">{error}</p>}
      {/* On a phone the two stack full width: side by side they do not fit next to the card's edges. */}
      <div className="mt-3 grid gap-1 sm:flex sm:items-center sm:gap-2">
        <Button variant={secondary ? 'outline' : 'default'} className="h-10" onClick={() => void post()} disabled={busy} data-testid="ride-offer-post">{copy.RIDE_POST_CTA}</Button>
        <Button variant="ghost" className="h-10 text-muted-foreground" onClick={() => void notNow()} disabled={busy} data-testid="ride-offer-not-now">{copy.RIDE_NOT_NOW}</Button>
      </div>
    </section>
  );
}
