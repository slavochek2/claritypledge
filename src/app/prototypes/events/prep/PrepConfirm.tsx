/**
 * @file PrepConfirm.tsx
 * @description P1336 screen 0, the confirmation of an event with a preparation. P1855: "You're registered" (RegisteredBlock) always
 * leads; then one step at a time (the room, the ride, the preparation) and, with none left, Share. An event with preparation off keeps RsvpConfirm's own screen.
 *
 * "Remind me by email" records the choice only: the existing 24h reminder ("Tomorrow") is the
 * reminder. No extra email is sent from here.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { savePreparation } from '@/app/data/event-prep-service';
import type { EventWithHost } from '@/app/types';
import { canvasAtEvent } from './prep-timing';
import { PrepBlock, PrepStatus, RegisteredBlock, RegisteredShare, seriesLabel, socialProofLine } from './PrepPieces';
import { usePrepState } from './use-prep-state';
import { recipeForEvent } from '../series-recipes';
import { LearnInvitation } from './PrepRoom';
import { preparationMark } from './preparation-mark';
import { useFinishedPreparation } from './use-auto-finish';
import { RoomWayOn, type RoomWay } from '../components/RoomWayOn';
import { RideOfferCard, useRideOffer } from '../rides/RideOffer';
import { RidePosted } from '../rides/RidePosted';
import { useDeclareAppMenu } from '@/app/components/layout/app-menu-override';
import { useHideTodaysStripForEvent } from '@/app/components/layout/app-shell/shell-nav';

const NOT_STARTED = { done: 0, total: 0, complete: false };

export function PrepConfirm({ event, roomWay = null }: {
  event: EventWithHost;
  /** P1855: the way on to the room, for someone who registered from it. */
  roomWay?: RoomWay | null;
}) {
  useLanguage();
  const { user, session, isLoading, sessionChecked } = useAuth();
  const viewerId = session?.user?.id ?? user?.id ?? null;
  const navigate = useNavigate();
  const recipe = recipeForEvent(event);
  // Round 10e: a hike's thank-you never shows the prep status (LearnInvitation reads its own), so it sends no prep reads.
  const state = usePrepState(event, recipe.prepare.offer ? undefined : user?.id);
  const finished = useFinishedPreparation(event, recipe.prepare.offer ? null : user?.id, state);
  const [remindSaving, setRemindSaving] = useState(false);
  const ride = useRideOffer(event, viewerId, { once: true, viewerPending: isLoading || !sessionChecked });
  const visit = `${event.id}:${viewerId}`;
  const [postedFor, setPostedFor] = useState<string | null>(null); // posted on this page, just now
  // "Not now" takes its own button away: the keyboard and a screen reader go on from the next step.
  const next = useRef<HTMLDivElement>(null);
  const toNext = () => next.current?.focus({ preventScroll: true });
  const reminded = state.prep?.prepChoice === 'remind';
  // P1542 VQA round 5: a hike's registration thank-you is a destination with the app menu (bottom tabs on a
  // phone). /confirm hides them by route for Clarity Night, whose pinned Prepare now would compete (P1387).
  useDeclareAppMenu(!!recipe.prepare.offer);
  // Round 6b: this page is inside the event the phone's "Today's event" strip points to — the strip steps aside.
  useHideTodaysStripForEvent(event.slug, !!recipe.prepare.offer);
  const started = !!state.prep?.startedAt;

  const remind = async () => {
    if (!user || remindSaving) return;
    setRemindSaving(true);
    try {
      state.setPrep(await savePreparation(event.id, user.id, { prepChoice: 'remind' }));
    } catch {
      toast.error(t`Could not save. Please try again.`);
    } finally {
      setRemindSaving(false);
    }
  };

  const proof = state.proof;
  const proofLine = proof ? socialProofLine('prepared for', proof.preparedPrevious, proof.preparedThis, seriesLabel(event)) : null; // i18n-ignore: a key socialProofLine switches on, never shown

  // P1855 (founder, 2026-12-16): one order for every flow, one step at a time: "You're registered" with its calendar; the room, when
  // the person came from it; the ride; the preparation; and, with no step left, the share icons. Each step waits for the one before.
  const roomOpen = roomWay?.state === 'open';
  const way = roomWay && <RoomWayOn event={event} way={roomWay} className="mt-6" />;
  const share = roomOpen ? null : <RegisteredShare event={event} />;
  if (recipe.prepare.offer) {
    return (
      <main className="mx-auto max-w-2xl px-4 pt-6 pb-20" data-testid="p1336-confirm">
        {/* Round 10b: the session's id, the one LearnInvitation uses (the profile can lag). */}
        <RegisteredBlock event={event} viewerId={viewerId} />
        {way}
        {ride.offer && viewerId && (
          <RideOfferCard
            key={ride.offer.key}
            event={event}
            viewerId={viewerId}
            offer={ride.offer}
            stay
            secondary={roomOpen}
            onEnd={(posted) => { if (posted) setPostedFor(visit); else toNext(); ride.end(posted); }}
            className="mx-auto mt-6 max-w-sm"
          />
        )}
        <div ref={next} tabIndex={-1} className="outline-none">
          {ride.step === 'posted' && <RidePosted eventId={event.id} justNow={postedFor === visit} className="mt-6" />}
          {/* Mounted during the ride too: it records a preparation finished elsewhere, or the reminder would ask for it. */}
          <LearnInvitation
            key={visit}
            event={event}
            className="mt-6"
            secondary={roomOpen}
            hold={ride.step === 'reading' ? 'placeholder' : ride.step === 'open' ? 'hidden' : undefined}
            onPutOff={toNext}
          >
            {share}
          </LearnInvitation>
        </div>
      </main>
    );
  }

  const known = !state.loading && !state.error && !state.arrivalError;
  const pinned = !finished && !roomOpen;
  return (
    // pb-48 on phones while the pinned Prepare now bar shows (P1387).
    <main className={`mx-auto max-w-2xl px-4 pt-6 ${pinned ? 'pb-48 lg:pb-20' : 'pb-20'}`} data-testid="p1336-confirm">
      <RegisteredBlock event={event} viewerId={viewerId} detailed>
        {known && <PrepStatus progress={finished ? { ...state.progress, complete: true } : state.progress} started={started} />}
      </RegisteredBlock>
      {way}
      {/* P1855: while the preparation is being read, or could not be, it counts as not started and its button is there. */}
      {!finished && (
        <div className="mt-6 border-t border-border pt-4">
          <PrepBlock
            progress={known ? state.progress : NOT_STARTED}
            minutes={known ? state.minutes : null}
            pendingMinutes={recipe.prepare.statedMinutes ?? null}
            required={canvasAtEvent(event)}
            mark={preparationMark(event) ?? undefined}
            secondary={roomOpen}
            reminded={reminded}
            proof={{ line: proofLine, people: proof?.preparedPeople ?? [] }}
            onPrepare={() => navigate(`/events/${event.slug}/prepare`)}
            onRemind={remind}
          />
        </div>
      )}
      {finished && share}
    </main>
  );
}
