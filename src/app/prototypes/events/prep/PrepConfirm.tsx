/**
 * @file PrepConfirm.tsx
 * @description P1336 screen 0, the confirmation of an event with a preparation. P1855: "You're registered" (RegisteredBlock) always
 * leads; the way to the room and then the preparation follow. An event with preparation off keeps RsvpConfirm's own screen.
 *
 * "Remind me by email" records the choice only: the existing 24h reminder ("Tomorrow") is the
 * reminder. No extra email is sent from here.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useAuth } from '@/auth';
import { savePreparation } from '@/app/data/event-prep-service';
import type { EventWithHost } from '@/app/types';
import { canvasAtEvent } from './prep-timing';
import { PrepBlock, PrepStatus, RegisteredBlock, seriesLabel, socialProofLine } from './PrepPieces';
import { usePrepState } from './use-prep-state';
import { recipeForEvent } from '../series-recipes';
import { LearnInvitation } from './PrepRoom';
import { preparationMark } from './preparation-mark';
import { useFinishedPreparation } from './use-auto-finish';
import { RoomWayOn, type RoomWay } from '../components/RoomWayOn';
import { RideOffer } from '../rides/RideOffer';
import { useDeclareAppMenu } from '@/app/components/layout/app-menu-override';
import { useHideTodaysStripForEvent } from '@/app/components/layout/app-shell/shell-nav';

const NOT_STARTED = { done: 0, total: 0, complete: false };

export function PrepConfirm({ event, groupChatUrl, roomWay = null }: {
  event: EventWithHost;
  groupChatUrl: string | null;
  /** P1855: the way on to the room, for someone who registered from it. */
  roomWay?: RoomWay | null;
}) {
  const { user, session, isLoading, sessionChecked } = useAuth();
  // R19: while the session is restored the viewer is not known yet, so a hike's calendar link waits (Codex final review).
  const viewerPending = isLoading || !sessionChecked;
  const navigate = useNavigate();
  const recipe = recipeForEvent(event);
  // Round 10e: a hike's thank-you never shows the prep status (LearnInvitation reads its own), so it sends no prep reads.
  const state = usePrepState(event, recipe.prepare.offer ? undefined : user?.id);
  const finished = useFinishedPreparation(event, recipe.prepare.offer ? null : user?.id, state);
  const [remindSaving, setRemindSaving] = useState(false);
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
      toast.error('Could not save. Please try again.');
    } finally {
      setRemindSaving(false);
    }
  };

  const proof = state.proof;
  const proofLine = proof ? socialProofLine('prepared for', proof.preparedPrevious, proof.preparedThis, seriesLabel(event)) : null;

  // P1855 (founder): one order for every flow: "You're registered", its quiet links, then the preparation. A hike's page had it
  // first (P1542 round 6: one calm, centred stack) and is the model; each flow keeps its own words for the preparation.
  const viewerId = session?.user?.id ?? user?.id ?? null;
  const roomOpen = roomWay?.state === 'open';
  const way = roomWay && <RoomWayOn event={event} way={roomWay} className="mt-6" />;
  if (recipe.prepare.offer) {
    return (
      <main className="mx-auto max-w-2xl px-4 pt-6 pb-20" data-testid="p1336-confirm">
        {/* Round 10b: the session's id, the one LearnInvitation and the chat-opened flags use (the profile can lag). */}
        <RegisteredBlock event={event} groupChatUrl={groupChatUrl} viewerId={viewerId} viewerPending={viewerPending}>
          {/* P1811 (founder, option A): the ride card first, right under the success. */}
          <RideOffer event={event} viewerId={viewerId} secondary className="mt-4 w-full max-w-sm text-left" />
        </RegisteredBlock>
        {way}
        <LearnInvitation event={event} className="mt-6" secondary={roomOpen} />
      </main>
    );
  }

  const known = !state.loading && !state.error && !state.arrivalError;
  const pinned = !finished && !roomOpen;
  return (
    // pb-48 on phones while the pinned Prepare now bar shows (P1387).
    <main className={`mx-auto max-w-2xl px-4 pt-6 ${pinned ? 'pb-48 lg:pb-20' : 'pb-20'}`} data-testid="p1336-confirm">
      <RegisteredBlock event={event} groupChatUrl={groupChatUrl} viewerId={viewerId} viewerPending={viewerPending} keepChatLink>
        {known && <PrepStatus progress={finished ? { ...state.progress, complete: true } : state.progress} started={started} />}
      </RegisteredBlock>
      {way}
      {/* P1855: while the preparation is being read, or could not be, it counts as not started and its button is there. */}
      {!finished && (
        <div className="mt-6 border-t border-border pt-4">
          <PrepBlock
            progress={known ? state.progress : NOT_STARTED}
            minutes={known ? state.minutes : null}
            pendingMinutes={recipe.prepare.statedMinutes ?? 10}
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
    </main>
  );
}
