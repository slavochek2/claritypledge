/**
 * @file EventRoomMeet.tsx
 * @description P1114 rev2 — `/events/:slug/meet`. The shipped `/meet` composition
 * (meeting-terms-page.tsx): the certificate scrolls under a fixed bottom bar carrying
 * the decision. Level stays 3 ("Reveal the gap"); the room has no level picker.
 *
 * NO level track (2026-08-21 round 3, founder: "this top thing where you say, you may ask,
 * reveal the gap, explain, delete... it's good to have within /meet on the general page of
 * /meet, but not within the event"). A round-1 blind review had argued the opposite — that
 * its absence made the page read as a bespoke document rather than as /meet — and it was
 * portaled into the shared nav slot on that basis. The founder's call overrides it: the
 * track is `locked` here, so it was three inert labels at the top of a projected screen.
 * Do not reinstate it for "consistency with /meet".
 *
 * Back button (2026-08-21 founder repro): always goes to /ready, unconditionally — unlike
 * the general /meet's FocusHeader (only shown when arrived via `fromReady` state), the
 * room has no legitimate way to reach /meet without readiness already meaning something.
 * Its visible label is bare "Back" ("simplify, call it back everywhere", round 3); the
 * destination stays in the aria-label.
 *
 * Public roster (2026-08-21, decisions.md): every room member is visible by name, grouped
 * by answer, not just the opted-in ones. Reverses the original Decision 2. This also fixes
 * "the roster doesn't update without a refresh": that symptom was the same RLS filter
 * silently dropping realtime delivery for any transition into a hidden state, not a
 * separate bug — see 20260821120000_p1114_public_roster_reversal.sql.
 *
 * ─── THE BAR IS THE SHIPPED /meet'S THREE STEPS (2026-08-21 round 2) ──────────────────
 *
 * The founder annotated the previous build "ugly!" over a single bar that stacked a status
 * line, a question, 11 rating buttons and 2 decision buttons at once, and annotated the
 * shipped /meet's equivalents "this is nice and simple!" (the two-button bar), "lets reuse
 * same component, content and behaviour please for event room!" (the rating card), and "i
 * like this design much better" (the answered bar). So the room now runs the SAME three
 * steps, in the same order, from the same components:
 *
 *   1. choosing — Opt in / Opt out, nothing else. Neither is pre-selected, neither is
 *      disabled. This is the step the founder called simple.
 *   2. rating   — the shared ComprehensionRatingCard, docked over the still-visible
 *      certificate, asking meeting-terms-page's own UNDERSTANDING_QUESTION. Its Submit is
 *      what actually writes. The card is the ONLY thing in the bar at this step: no status
 *      line above it, no cancel below it (both deleted by the founder in round 3).
 *   3. answered — "You opted in" / "You opted out" + "Change your choice" (founder's exact
 *      labels, replacing the shipped page's "Accepted…" / "End meeting").
 *
 * The rating still gates BOTH answers (founder, 2026-08-21: "require for both"). What
 * changed is WHEN it is asked, not WHETHER: the answer is now chosen first and committed by
 * the rating, rather than the rating unlocking the answer.
 *
 * DO NOT re-justify this ordering by citing meeting-terms-page.tsx's lines about asking the
 * number after the answer ("a low number reads as refusal…"). That argument rests on that
 * page writing NOTHING anywhere — the number stays between two people in a room. Here the
 * number is persisted AND published next to the person's name, which reintroduces exactly
 * the inflation pressure the ordering was meant to remove (adversarial review, 2026-08-21).
 * The ordering is here because the founder asked for this shape, and that is the whole of
 * the reason. If publication of the number is ever revisited, revisit this with it.
 *
 * REVISED 2026-09-18 (founder: "they need to be shown as opt in or opt out right away, not
 * after they click how much they understand"). The tap now WRITES the answer, with no
 * rating, so the projected roster moves the person into Opted in / Opted out at once; the
 * rating step then attaches the number to that answer (migration 20260918120000 — the
 * history row is written for the answer, not again for the rating). The rating is still
 * asked of both answers and the card still has no way around it: a person who leaves
 * mid-card comes back to the card, because the step is derived from server state
 * (answered, no rating yet -> rating). What changed is that the roster no longer hides an
 * answer while its number is pending — the row simply shows no "understood at" yet.
 *
 * Bottom-bar height is MEASURED, not a static pb-N: the bar's height differs by several
 * times between steps, and a fixed padding sized for one clips the last roster row under
 * another. Same ResizeObserver-on-ref pattern as meeting-terms-page.tsx's own rating bar.
 */
import { useLanguage } from '@/i18n/use-language';
import { follow } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { TranslatedNote } from '@/i18n/translated-note';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { markRoundEvent } from '@/lib/round-event-registry';
import { useLocation } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { useHideTodaysStripForEvent } from '@/app/components/layout/app-shell/shell-nav';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAuth } from '@/auth';
import {
  CertificateFrame,
  CertificateOathBody,
} from '@/app/components/agreements/certificate-frame';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { HOST_VOICED_UNDERSTANDING_QUESTION, HostAsksLine } from './host-asks';
import { RoomTranscribeIdleBar } from '@/app/components/session/room-capture-bar';
import { RoomHeadCapture, RoomHeadRow, RoomStickyHead } from './RoomChrome';
import { useRoomWrite } from './use-room-write';
import { useRoomRoster } from './use-room-roster';
import { useEventRoomCounts } from './use-event-room-counts';
import { hikeNotHereLine } from './hike-copy';
import { useRoomBack } from './use-room-back';
import { FixedBottomBar } from '@/app/components/shared/fixed-bottom-bar';
import { PersonRow } from '@/app/components/shared/PersonRow';
import { sectionsForLevel, type MeetingTermsLevel } from '@/app/content/meeting-terms';
import { PRIMARY_BUTTON_CLASS, ANSWER_BUTTON_CLASS, BAR_FADE_CLASS, BAR_INNER_CLASS } from '@/app/components/agreements/meeting-principle-view';
import { UNDERSTANDING_QUESTION } from '@/app/components/agreements/meeting-principle-copy';
import { setRoomOptIn, setRoomRating, resetRoomAnswer } from '@/app/data/event-room-service';
import { EVENT_GRACE_HOURS } from '@/app/data/events-service-real';
import { EventRoomGateScreen, isMastermindHost, roomEntryFallback } from './EventRoomGate';
import { useEventRoomAccess, useEventRoomSelf } from './EventRoomAccess';
import { isOnlineEvent } from './EventMeetingRoom';
import { NeedsConnection } from '@/app/components/offline/needs-connection';
import { RoomPreparation } from '../prep/RoomPreparation';
import { EventSharedCanvases } from '@/app/components/canvas/event-shared-canvases';
import { feedbackAlwaysOpen, feedbackOpenAnytime, defaultRoomStep, recipeForEvent } from '../series-recipes';
import { usePrepState, type PrepState } from '../prep/use-prep-state';
import { ClarityContentLoader, ClarityPageLoader } from '@/components/ui/clarity-loader';
import { PrepFlow } from '../prep/EventPrepPage';
import { PracticeRooms } from './PracticeRooms';
import { RosterWait } from './EventRoomRosterWait';
import { SHOW_PRACTICE_ROOMS } from './practice-rooms-switch';
import { FlowRoundCard, type RoundMoment } from '../rounds/FlowRoundCard';
import { RoomSteps, type RoomStep } from '../rounds/RoomSteps';
import { hiddenRoomSteps } from '../rounds/hidden-room-steps';
import { eventCanvasTiming, useMyCanvasShared } from '../rounds/canvas-setup';
import { CanvasSetupPhoneCard } from '../rounds/CanvasSetupParts';
import { beforeRoundsStep, pickedStep } from '../rounds/room-landing';
import { useFeedbackFinished } from '../use-feedback-finished';
import { CloseInRoom } from '../close/CloseInRoom';
import { RoomCloseView } from './RoomCloseView';
import { useRoomViews } from './use-room-views';
import { useEventCommunityName, useEventMembership } from '../use-event-community';
import { PINNED_FADE_CLASS, PINNED_FADE_OFF_CLASS, PINNED_FLAT_DESKTOP_CLASS, useScrolledToEnd } from '../prep/prep-ui';
import type { EventRoomMember } from '@/app/types';


const PRINCIPLE_LEVEL: MeetingTermsLevel = 3;
let PRINCIPLE_TITLE = follow(() => t`Clarity Meeting Principle`, (words) => { PRINCIPLE_TITLE = words; });

/**
 * Three columns from `min-[1600px]`, not `xl` (1280px) — round 4, founder: "the clarity
 * meeting principle is now not the main thing, but it should be the main thing… the drawer
 * and the action, the CTAs, they have to be in the middle… otherwise it's too weird to see
 * CTA shifted left." The certificate sits on the PAGE's centre line (column 2), the roster
 * is a narrow right-margin card (column 3, capped below), and column 1 is an empty spacer —
 * matching column 3's `minmax(0,1fr)` share so the certificate centres in the viewport
 * rather than merely in the content left of a wide roster.
 *
 * `min-[1600px]` is derived, not guessed, from the layout's own numbers: cert(42rem=672px)
 * + 2 gaps(2×4rem=128px) + 2×roster-cap(2×22rem=704px) + page padding(2×2rem=64px) = 1568px
 * is the exact viewport where both flanking columns first reach a full 22rem each; 1600
 * rounds that up for a small safety margin. Below that point the two-way split still gives
 * the roster LESS than 22rem (its cap is a ceiling, not a floor), which visual QA caught
 * squeezing the roster row into an avatar/badge/rating-text collision at 1400–1440px — the
 * same overflow class already documented below 320px on the OLD two-column geometry, just
 * reached from the desktop end this time. Below 1600: unchanged single stacked column.
 *
 * gap-16 (4rem) clears the certificate's own `shadow-[0_20px_60px_-15px]`, which extends
 * roughly 60px sideways and would otherwise bleed under the first roster rows. Both flanking
 * columns are `minmax(0,1fr)`, NOT bare `1fr` — bare `1fr` is shorthand for
 * `minmax(auto,1fr)`, so its minimum is the CONTENT's min-content width, not 0. A bare `1fr`
 * column 3 blows out past its fair share to fit the roster's content while empty column 1
 * shrinks to compensate, visibly un-centring the certificate (visual QA, round 4
 * verification pass — this is what a `minmax(0,1fr)` breakpoint recheck actually caught,
 * distinct from the squeeze issue above). `minmax(0,…)` pins the minimum to 0 so both
 * flanking tracks split remaining space equally regardless of content, and the roster's own
 * `max-w-[22rem]` handles sizing within its track.
 */
// Built ON the shipped page's BAR_INNER_CLASS rather than restating its value, so the
// mobile/tablet measure the two surfaces share stays one string. `max-w-7xl` (1280px) is
// dropped at this breakpoint — capping the container at 1280 would re-create the exact
// squeeze this breakpoint move exists to avoid.
const PAGE_CONTAINER = cn(BAR_INNER_CLASS, 'min-[1600px]:max-w-none min-[1600px]:px-8');
const THREE_COLUMN =
  'min-[1600px]:grid min-[1600px]:grid-cols-[minmax(0,1fr)_minmax(0,42rem)_minmax(0,1fr)] min-[1600px]:gap-16 min-[1600px]:items-start';
/** Column 3's cap — without it the roster grows to fill its whole `1fr` track instead of
 * reading as a narrow margin card. */
const ROSTER_COLUMN_CLASS = 'min-[1600px]:max-w-[22rem]';

/** One roster row: PersonRow plus what that person answered, spelled out rather than
 * abbreviated — founder, 2026-08-21: "put here what they answered e.g. 'understood at
 * 4/10'". Undecided members never carry a rating. Since 2026-09-18 an opted-in / opted-out
 * row can be briefly without one too — the answer is written on the tap, the number when
 * submitted — and then shows no trailing text until it arrives. */
function RosterRow({ member, showEarBadge = true }: { member: EventRoomMember; showEarBadge?: boolean }) {
  return (
    <PersonRow
      profileId={member.profileId ?? member.id}
      slug={member.profileSlug ?? ''}
      name={member.displayName}
      avatarColor={member.profileAvatarColor ?? '#3B82F6'}
      avatarUrl={member.profileAvatarUrl}
      isPledger={member.profileHasPledged}
      earCount={member.profileEarCount}
      showEarBadge={showEarBadge}
      linkToProfile={!!member.profileId}
      // Through PersonRow's own trailing slot, NOT as a sibling beside it: rendered
      // alongside, the text landed outside the row card's border and read as a stray label
      // floating in the gutter (visual QA, 2026-08-21). PersonRow's name column is
      // `flex-1 min-w-0`, so it yields to this rather than pushing it off-screen.
      trailing={
        member.comprehensionRating != null ? (
          <span className="inline-flex shrink-0 items-center gap-0.5">
          {member.comprehensionRating != null && (
          <span
            data-testid="room-roster-rating"
            // whitespace-nowrap: letting "understood at" wrap above the number would turn
            // every answered row into a two-line row.
            className="shrink-0 whitespace-nowrap text-xs text-muted-foreground"
          >
            {/* The words are dropped below sm, the number never is. At 320px the full
                phrase is ~110px of a ~290px row and truncated names down to a single
                letter — "A…", "J…" (visual QA, 2026-08-21); at 375px they were still
                cutting at ~8 characters. Names are the primary content of a roster a
                facilitator reads off a wall, so they get the width back. Nothing is lost:
                the group heading directly above already says opted in or opted out, which
                is the only thing "understood at" was disambiguating. */}
            <Trans><span className="hidden sm:inline">understood at </span>{member.comprehensionRating}/10</Trans>
          </span>
          )}
          </span>
        ) : undefined
      }
    />
  );
}

/** Renders nothing when the group is empty — founder, 2026-08-21 round 3: "hide groups that
 * have 0, no need to count totals, not needed". Round 4 reverses the second half of that:
 * the roster is now a card that reads like `EventDetail.tsx`'s Participants card, which
 * always carries a count, and the founder asked for it again this round — headings now read
 * "Opted in (2)". The empty-group hide stays; only the "(N)" omission is reversed.
 *
 * The blank-roster case this could produce is covered one level up, NOT here: a group that
 * knows only about itself cannot tell "nobody is undecided" (worth saying) from "the whole
 * roster failed to load" (must never render as silence). See the caller.
 *
 * Exported unchanged for P1336's registration onboarding, which shows the same roster. */
export function RosterGroup({
  title,
  testId,
  members,
  showEarBadge = true,
  count,
}: {
  title: string;
  testId: string;
  members: EventRoomMember[];
  /** P1336: false hides each row's ear badge (registration roster). Default true: the room. */
  showEarBadge?: boolean;
  /** P1675: the host's merged server number for a hike's Undecided group; replaces the member count in the heading. */
  count?: number;
}) {
  if (members.length === 0 && !count) return null;
  return (
    <div data-testid={testId} className="space-y-2">
      <h3 className="text-sm font-semibold text-foreground">{count === undefined ? <>{title} ({members.length})</> : <>{title} ({count})</>}</h3>
      <div className="space-y-2">
        {members.map((member) => (
          <div key={member.id} data-testid="room-roster-item">
            <RosterRow
              member={member}
              showEarBadge={showEarBadge}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

export function EventRoomMeet() {
  useLanguage();
  const access = useEventRoomAccess();
  const { slug, event, granted, offline: accessOffline } = access;
  const isOnline = isOnlineEvent(event);
  const { self, loading: selfLoading, refresh, runSelfWrite } = useEventRoomSelf(event, granted && !isOnline);
  const { user } = useAuth();
  // P1307 Part 1: set by the ready screen when the switch was on but the room could not be
  // joined. Navigation state, so it does not survive a reload — it describes that one attempt.
  const location = useLocation();
  // P1562 §2: the room's Back table (to readiness or to the event, past every room entry) — see use-room-back.ts.
  const roomBack = useRoomBack(slug);
  // P1542 (founder 2026-10-23): a hike's bar starts with "Learn" (the learning flow), checked once it is complete.
  const learnsInBar = !!recipeForEvent(event).room.steps?.learn;
  const learnState = usePrepState(learnsInBar && event ? event : null, user?.id);
  // P1542 round 6 (G): a hike's room has one header on every view — the shell's "← Back to the event" — and Back
  // ALWAYS lands on the event page: a pop when the event page opened the room (its Room tab marks the route state,
  // carried through /room and the learning), otherwise a replace with the event. Never "the previous step".
  const shellBack = !!recipeForEvent(event).room.backToEvent;
  // Round 6 (B): finished feedback ends the room's offer and ticks its step.
  const feedbackRead = useFeedbackFinished(event?.id, granted && !!recipeForEvent(event).roomClose.finished);
  // P1542 review G2: the feedback finished INSIDE the room counts at once (its thank-you was reached here).
  const [finishedHere, setFinishedHere] = useState(false);
  const feedbackFinished = finishedHere || feedbackRead;
  // Round 6b: the phone's "Today's event" strip would point here — it steps aside inside a hike's room.
  useHideTodaysStripForEvent(event?.slug, shellBack);
  // Round 6c (E): once the feedback is in, a definite non-member is invited to join right here (the thank-you's offer).
  const offerJoin = shellBack && feedbackFinished === true && !!recipeForEvent(event).joinOffer.named;
  const member = useEventMembership(event, offerJoin, user?.id);
  const community = useEventCommunityName(event, offerJoin);
  const [startFailed, setStartFailed] = useState(false);
  const transcriptionFailed =
    startFailed || (location.state as { transcriptionFailed?: boolean } | null)?.transcriptionFailed === true;
  // The answer writes, their latch and the metered re-read after a failure (use-room-write.ts).
  const { submitting, writeFailed, setWriteFailed, reconciled, stuck, runWrite, retryReconcile, stepKeyRef } = useRoomWrite(runSelfWrite, refresh);

  // Measured bottom-bar height (see file doc comment) — same pattern as
  // meeting-terms-page.tsx's ratingBarHeight.
  const [barHeight, setBarHeight] = useState(0);
  // Round 6e: a hike's fade above the Opt in bar goes once the certificate is scrolled to its end.
  const [endRef, atEnd] = useScrolledToEnd(barHeight);
  // P1337 walkthrough 4: once answered, the principle folds to one line; this opens it again.
  const [principleOpen, setPrincipleOpen] = useState(false);
  // P1337: the round's moment, reported by the round card (it owns the poll). While you sit at a
  // table the page is your table (walkthrough 6); the step bar names the moment (walkthrough 7).
  const [moment, setMoment] = useState<RoundMoment>({ seated: false, atTable: false, eveningOver: false, live: false, waiting: false, nextVersionOffered: false });
  const seated = moment.seated;
  const [roundsStarted, setRoundsStarted] = useState(false);
  // P1529 E5: a sales mastermind whose canvas is made at the event has a Canvas tab, open from arrival (no host step).
  const canvasTab = !!event && recipeForEvent(event).mastermind && eventCanvasTiming(event) === 'at_event';
  // The recording bar on other pages (the canvas opened from here) says the round-event words for this event.
  const roundEventId = event && recipeForEvent(event).mastermind ? event.id : null;
  useEffect(() => { if (roundEventId) markRoundEvent(roundEventId); }, [roundEventId]);
  // A step behind the current one the person tapped back to; null = follow the evening.
  // P1542 round 5: the learning (shown inside the room's frame) returns here on a named step (its finish: Opt in).
  const [viewingBack, setViewingBack] = useState<RoomStep | null>(() => (location.state as { roomStep?: RoomStep } | null)?.roomStep ?? null);
  const [canvasShared, setCanvasShared] = useMyCanvasShared(event?.id, canvasTab && granted, viewingBack);
  // Founder 2026-10-26 (item 4): the Learn step is drawn INSIDE this page, under the same mounted "Back to the event"
  // and step bar. It used to navigate to /prepare?from=room and back through /room → /meet: three route changes, each
  // remounting the page (LazyRoute keys on the pathname) and reloading its data, so the chrome flashed on every tab.
  // Round 8b: the Learn view is a history entry of its own (?view=learn on the same /meet path — LazyRoute keys on the
  // pathname only, so the page does not remount), so the phone's Back from the learning returns to the room's step.
  // Founder UAT round: Share feedback opens here too (?view=feedback) — use-room-views.ts.
  const { learning, feedback, learnThenJoin, openLearn, openFeedback, leaveView, backFromView } = useRoomViews(learnsInBar);
  const learningRef = useRef(learning);
  learningRef.current = learning;
  // Round 8b (Codex HIGH 2): once opened, the learning stays MOUNTED (hidden while another step is shown), so its one
  // serialized save queue and its in-memory progress survive tab switches — a remount would start a second queue
  // that can race the first.
  const [learnMounted, setLearnMounted] = useState(false);
  // Round 8b (Gemini MED 4): the learning's step header is portalled into the room's sticky head, so it stays pinned.
  const [learnHeadSlot, setLearnHeadSlot] = useState<HTMLDivElement | null>(null);
  const barObserver = useRef<ResizeObserver | null>(null);
  const setBarRef = useCallback((node: HTMLDivElement | null) => {
    barObserver.current?.disconnect();
    barObserver.current = null;
    if (!node) {
      setBarHeight(0);
      return;
    }
    setBarHeight(node.getBoundingClientRect().height);
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(([entry]) => {
        setBarHeight(entry.target.getBoundingClientRect().height);
      });
      observer.observe(node);
      barObserver.current = observer;
    }
  }, []);
  useEffect(() => () => barObserver.current?.disconnect(), []);

  // `self` is only ever refetched by this component's own write handlers, so without this
  // it goes stale the moment the SAME PERSON answers anywhere else — a second device, or
  // this tab left open while they answered on their phone. The roster would show them
  // under "Opted in" while their own bar still read "You have not answered yet.", and
  // answering again would INSERT a second row into event_room_answers (adversarial code
  // review, 2026-08-21). Refreshing self alongside the roster keeps one source of truth
  // rather than reconciling two that can disagree.
  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; }, [refresh]);

  // P1562: the roster with its read state (P1586's pending / ready / failed) — see use-room-roster.ts.
  const { roster, status: rosterStatus } = useRoomRoster(event?.id, () => { void refreshRef.current(); }, self);

  // P1386: no prepared / mic marks here — this page is projected on the wall. The host reads them on
  // the event page (founder, 2026-10-02).

  /** The tap on Opt in / Opt out. Writes the answer with no rating, so the roster shows it
   * at once; the step then derives to `rating` from server state. With no `self` (the
   * room could not be joined) there is nothing to write to — say so rather than ignore the
   * tap. */
  const handleAnswer = useCallback((answer: boolean) => {
    if (!self) { setWriteFailed(true); return; }
    void runWrite(() => setRoomOptIn(self.id, answer, null));
  }, [self, runWrite]);

  /** Attaches the number to the answer this screen shows, compare-and-set: if the answer
   * changed on another device meanwhile, the RPC refuses rather than flipping it back
   * (migration 20260918120100), and the refresh in `runWrite` shows the current answer. */
  const handleSubmitRating = useCallback((rating: number) => {
    if (!self || self.optedIn == null) return;
    const expected = self.optedIn;
    void runWrite(() => setRoomRating(self.id, expected, rating));
  }, [self, runWrite]);

  const handleChangeChoice = useCallback(() => {
    // Same latch as the other writes, and SHARED with them rather than a second one: a
    // reset racing a submit would leave the local step and the server answer disagreeing
    // about which one landed last.
    if (!self) return;
    void runWrite(() => resetRoomAnswer(self.id));
  }, [self, runWrite]);

  // An error belongs to the step it happened in. A tap whose response was lost can still
  // have committed; when realtime then moves the step on, "That didn't save" must go too.
  // Keyed on the same derivation as `step` below, computed here because hooks must run
  // before the early returns.
  const stepKey = self?.optedIn == null ? 'choosing' : self.comprehensionRating == null ? 'rating' : 'answered';
  stepKeyRef.current = stepKey;
  useEffect(() => { setWriteFailed(false); }, [stepKey]);
  // A new moment (seated, at the table, the evening over) brings the page back to it.
  useEffect(() => { setViewingBack(null); }, [moment.seated, moment.atTable, moment.eveningOver]);
  // P1675 section 6 (hikes only, so Clarity Night's room is unchanged): the count RPC every 30 s while the room is open.
  // Attendees get only notHere; the host also gets the merged undecided number (never shown to attendees).
  // Called here, above the early returns, like every hook in this component: below them, the first room render after the
  // loader, offline or gate screen ran one hook more than the render before it and React threw #310 (P1730).
  // Off where the room has not shown yet or cannot work: not behind the offline screen (an offline access read
  // keeps the event and registration, so granted stays true and the poll would call a dead network), and not before the
  // seat read ends (it joins a first arrival, and a read sent before that counts this person as "registered, not here
  // yet"). selfLoading turns true only for a new event, so neither gate flickers mid-session. The access loader is not a
  // gate: it flashes on a reconnect after a cached or offline read, and toggling here would reset the counts and re-read.
  // The slug check scopes it to this room: moving to another room's URL keeps the old event until the new read lands.
  const roomCounts = useEventRoomCounts(
    event?.id,
    granted && !accessOffline && !selfLoading && event?.slug === slug && recipeForEvent(event).registration === 'hike',
  );

  const fallback = roomEntryFallback(access, isOnline, selfLoading, false, EventRoomGateScreen);
  if (fallback) return fallback;

  // The clock's close (start + grace) — unless the host is still running a round
  // (walkthrough 9: a phone closed mid-round while the host screen ran on).
  const pastGrace = event
    ? Date.now() >= new Date(event.datetime).getTime() + EVENT_GRACE_HOURS * 60 * 60 * 1000
    : false;
  const isFrozen = pastGrace && !moment.live;
  // The host ended the evening (before the grace close) counts as over too, as the default step below reads it.

  const inMembers = roster.filter((m) => m.optedIn === true);
  const outMembers = roster.filter((m) => m.optedIn === false);
  const undecidedMembers = roster.filter((m) => m.optedIn == null);
  // P1675 section 6: the host alone sees the merged In / Out / Undecided (the server returns them only to the host).
  const hostMerged = event && user && event.hostId === user.id ? roomCounts : null;
  const hostMergedUndecided = hostMerged?.undecided;

  // Derived from server state alone: no answer -> choosing; an answer with no number yet ->
  // rating; both -> answered. The same person answering on another device reaches here too,
  // because `self` refreshes with the roster (see above).
  const answered = self?.optedIn != null;
  const step: 'choosing' | 'rating' | 'answered' =
    !answered ? 'choosing' : self?.comprehensionRating == null ? 'rating' : 'answered';

  /**
   * Empty during the rating step, on the founder's instruction (2026-08-21): the card
   * already says what to do, and a line above it narrating "Opting in — give a number to
   * confirm" restated the obvious directly under the two buttons that had just been
   * tapped. The element itself stays mounted in every step regardless — see the render.
   */
  const statusText =
    step === 'answered'
      ? self?.optedIn
        ? t`Opted in`
        : t`Opted out`
      : step === 'rating'
        ? ''
        : ''; // Walkthrough 9: the question above the principle already asks; no status line.

  // Once answered, the answer lives on the folded principle line, not in a bar over the page
  // (founder walkthrough 4: "once accepted, attendees shouldn't keep seeing the meeting principle").
  const barHidden = step === 'answered';

  // P1337 walkthrough 7 — where the evening has this person now. Close only when the host ended
  // the rounds or the event closed; Table, then Compare, while seated in a round.
  // P1542: a series' room may have no readiness step and no rounds (a hike's), and may open Feedback at the
  // event's start instead of waiting for the host to end the evening.
  const roomRecipe = recipeForEvent(event);
  const hiddenSteps = hiddenRoomSteps(roomRecipe);
  const currentStep: RoomStep =
    ((isFrozen || moment.eveningOver) && !hiddenSteps.includes('close')) || feedbackAlwaysOpen(event)
      ? 'close'
      : moment.seated
        ? moment.atTable ? 'compare' : 'table'
        : step === 'answered' && !writeFailed && roomRecipe.room.rounds
        ? beforeRoundsStep({ canvasTab, roundsStarted }) // walkthrough 9: answered → wait at Table, or at Canvas when it is made at the event (a failed save stays to show it)
        : 'principle';
  // A room with no rounds that opened Feedback at the start still opens on the principle and roster (the
  // Close step is one tap away); once the evening is over it opens on Close like every room.
  // P1542 (founder 2026-10-23): the default step (defaultRoomStep). Only a step that is open can be the default.
  // Founder 2026-10-23, one rule for every event: until (start + duration − 30 min) the room opens on the event's
  // main step (a hike: Opt in; Clarity Night: where it lands today); from then on on Feedback — when Feedback is open
  // (a Clarity Night's opens when the host ends the evening). Either one is a tap away.
  const mainView: RoomStep = !roomRecipe.room.rounds ? 'principle' : currentStep;
  const defaultView: RoomStep = isFrozen || moment.eveningOver
    ? currentStep
    : event && defaultRoomStep(event) === 'close' && currentStep === 'close' ? 'close' : mainView;
  const viewing: RoomStep = viewingBack ?? defaultView;
  // Round 8b: "Back to the event" from inside the learning skips the Learn entry this page pushed: two entries down is
  // the event page when the event page opened the room; otherwise replace with the event, as everywhere else.
  // Round 8c: how many room entries this page has pushed above the one the event page opened, carried IN the history
  // state (so it survives a reload): opening Learn pushes one (?view=learn on the same path — no remount), leaving it
  // by a tab REPLACES that entry with the plain room (deterministic: no async pop racing the chosen step or a following
  // navigation), and the phone's Back from Learn pops it (the entry below carries its own count).
  // P1562: "Back to the event" returns past those entries in one traversal (useBackToEvent, use-room-back.ts).
  const onStep = (next: RoomStep) => {
    leaveView();
    if (next === 'ready') {
      roomBack.backToReady();
      return;
    }
    setViewingBack(pickedStep(next, defaultView));
  };
  // P1542: the card's words come from the series' recipe (Clarity Night's are the default).
  const closeCopy = recipeForEvent(event).roomClose;
  const showPrinciple = viewing === 'principle' && !learning;
  // Walkthrough 9 (founder): Table shows the table only — your answer, Change and who opted in
  // stay on Principle, one tap back.
  const showAnswered = showPrinciple;

  const stepBar = (
    <RoomSteps
      current={currentStep}
      viewing={learning ? null : feedback ? 'close' : viewing}
      onSelect={onStep}
      // P1718 review round 7: the mastermind's host never sees Ready (R9), so the tab would only bounce back here.
      hidden={isMastermindHost(event, self?.profileId) ? [...hiddenSteps, 'ready'] : hiddenSteps}
      closeOpen={feedbackOpenAnytime(event)}
      tableOpen={roomRecipe.mastermind}
      phoneTicks={!roomRecipe.mastermind}
      withCanvas={canvasTab}
      labels={roomRecipe.room.steps ? { principle: roomRecipe.room.steps.principle, close: roomRecipe.room.steps.close } : undefined}
      learn={learnsInBar && event
        // Round 6 (G): moving between the room's own steps REPLACES, so the room is one history entry and Back
        // can never return into the learning; the event-page marker travels along for the header's Back.
        ? {
            done: !learnState.loading && !learnState.error && learnState.learned,
            label: roomRecipe.room.steps?.learn ?? undefined,
            active: learning,
            // In place, in this mounted page (the loader, or a retry, until the learning's state is known).
            onOpen: () => openLearn(),
          }
        : undefined}
      // Round 6: a tick means this person did it — Opt in once answered, Give feedback once finished.
      // P1718 R10: Ready only once a value is stored, so a skip is not shown as done.
      done={{ ...(shellBack ? { principle: answered, close: feedbackFinished === true } : {}), ready: self?.readinessValue != null }}
      canvasDone={canvasTab ? canvasShared : undefined}
      className="min-w-0 flex-1"
    />
  );

  return (
    // Padding is MEASURED (barHeight), not a static class — see the file doc comment.
    <div data-testid="room-meet" style={barHeight > 0 && !barHidden && showPrinciple ? { paddingBottom: barHeight + 16 } : undefined}>
      {/* No level stepper here. The shipped /meet shows "You may ask / Reveal the gap /
          Explain back" because a visitor arriving there is choosing a level and needs to
          see where they are in that ladder. Inside an event room there is no ladder: the
          level is fixed at 3, the track is rendered `locked`, and every tap on it is a
          no-op — three inert labels occupying the top of a projected screen. Removed on
          the founder's instruction, 2026-08-21: keep it on the general page, hide it in
          the room. Do not reinstate it as "consistency with /meet" — the two pages are
          consistent in the parts a person can act on, which this is not. */}
      <h1 className="sr-only">{PRINCIPLE_TITLE}</h1>

      {/* P1337: transcription is started from the room itself — the banner's idle state, in the
          place the running banner takes once it starts. */}
      {/* Walkthrough 9: the transcribe bar and the step bar stay on screen while Compare's rows
          scroll. Pinned under the fixed nav, below the offline strip's push; the running capture
          bar is drawn inside the head (P1429 A4 — see room-head-offset.ts). */}
      <RoomStickyHead>
      {/* Founder, solo test 2026-11-02 (supersedes P1562 §1 and UAT 2026-10-29): "← Event" on the tabs row, always to the
          event, the arrow alone below 360px; the transcription bar (running, or idle for a series that transcribes; a
          hike has none) directly under that row, full width, on desktop and phones. */}
      {/* UAT 2026-11-11 (supersedes the line above): the recording banner, running or idle, is the very top, so starting swaps one for the other in place: the recording banner is the very top, full width, with no navigation in it; the Back and the tabs sit under it. */}
      <RoomHeadCapture
        eventId={event?.id}
        roundEvent={roomRecipe.mastermind}
        idle={event && !isFrozen && !moment.eveningOver && roomRecipe.room.transcribe ? (
          <RoomTranscribeIdleBar
            eventId={event.id}
            displayName={user?.name || user?.email || 'Participant' /* i18n-ignore: saved as the name */}
            onFailed={() => setStartFailed(true)}
            roundUpdates={roomRecipe.mastermind}
            emphasize={moment.live && moment.seated}
          />
        ) : undefined}
      />
      <RoomHeadRow
        className="mx-auto w-full max-w-2xl px-4 pt-3 pb-2 lg:max-w-none lg:px-8"
        onBack={roomBack.backToEvent}
        tabs={stepBar}
      />
      {/* Round 8b: the embedded learning's step header (step name + progress) lands here, inside the sticky head. */}
      {(learnsInBar || feedback) && <div ref={setLearnHeadSlot} data-testid="room-learn-head" />}
      </RoomStickyHead>
      {event && user && learnsInBar && (learning || learnMounted) && (
        <LearnInRoom
          active={learning}
          state={learnState}
          onMounted={() => setLearnMounted(true)}
          render={() => (
            <PrepFlow
              event={event}
              groupChatUrl={null}
              state={learnState}
              viewerId={user.id}
              room={{
                active: learning,
                headSlot: learning ? learnHeadSlot : null,
                thenJoin: learnThenJoin,
                nextStep: answered && !hiddenSteps.includes('table') ? 'table' : 'principle',
                // P1542 review G3: learning a non-learner's Join started ends on the group terms, still in the room.
                // Round 4 (R5): a finish that lands after the person picked another view changes nothing.
                onStep: (next) => {
                  if (!learningRef.current) return;
                  if (learnThenJoin) return openFeedback(true, true);
                  leaveView();
                  setViewingBack(pickedStep(next, defaultView));
                },
              }}
            />
          )}
        />
      )}
      {/* P1542 review round 4: drawn only while shown (no hidden second copy of the close). Typed answers survive a
          tab switch in the tab's storage (use-close-draft.ts); the tick comes only from a persisted finish. */}
      {/* P1529 H3: the next version lives in Table; Feedback only says so, at the top, while one is waiting. */}
      {(viewing === 'close' || feedback) && !learning && moment.nextVersionOffered && (
        <div className={PAGE_CONTAINER}>
          <button type="button" onClick={() => onStep('table')} className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-blue-600 underline" data-testid="room-next-version-link">
            <Trans>Your next version is waiting in Table &rarr;</Trans>
          </button>
        </div>
      )}
      {event && user && feedback && (
        <CloseInRoom
          event={event}
          viewerId={user.id}
          room={{ headSlot: learnHeadSlot, leave: backFromView, onFinished: () => setFinishedHere(true), learnThenJoin: () => openLearn(true) }}
        />
      )}
      <div className={learning || feedback ? 'hidden' : undefined}>
      <div className={PAGE_CONTAINER}>
        {/* P1336: the preparation stays one tap away for someone who joined without it. The host's
            way to the host panel is the event's Host tab (P1430), not a link here. */}
        {/* P1542 UAT 2026-10-23: where the recipe makes it optional learning (a hike), it is one quiet link that sits
            before the principle, on the Principle view only — after the hike, Feedback is the one thing on screen. */}
        {/* Founder 2026-10-23: where the bar has a Learn step (a hike), that step IS the link; nothing here. */}
        {!seated && !learnsInBar && (
          <div className={cn('mt-2 flex items-center gap-3', roomRecipe.prepare.offer ? 'justify-start' : 'justify-end')}>
            <RoomPreparation event={event} roundsStarted={roundsStarted} />
          </div>
        )}
        {/* P1515, moved here from the event page (founder): the canvases shared with this event, for the people the room admits.
            P1529: on the Table step only while not seated; a room with no Table step (a hike's) keeps it on the Principle view. */}
        {/* The mastermind's Table step shows them itself, collapsed at the bottom of the waiting state (MastermindOtherCanvases). */}
        {!seated && !(roomRecipe.mastermind && viewing === 'table') && event && event.status !== 'cancelled' && viewing === (hiddenSteps.includes('table') ? 'principle' : 'table') && (
          <EventSharedCanvases eventId={event.id} viewerId={user?.id} enabled={!!user} />
        )}
        {transcriptionFailed && (
          // P1307 Part 1: the join RPC failed or timed out. The person still lands here, with no
          // bar and nothing captured, and is told so. [FOUNDER DECISION: copy — PROPOSED, build
          // with it and confirm at the live look]
          <p role="status" className="mt-2 text-sm text-muted-foreground" data-testid="room-transcription-failed">
            <Trans>Transcription couldn&rsquo;t start.</Trans>
          </p>
        )}
      </div>

      <div className={cn(PAGE_CONTAINER, THREE_COLUMN, 'pt-4')}>
        {/* Column 1 — empty spacer. Its only job is to be the same `1fr` share as column 3
            so column 2 (the certificate) lands on the page's centre line rather than merely
            centred in the space left of a wide roster. */}
        <div aria-hidden="true" className="hidden min-[1600px]:block" />

        <div className="space-y-4">
          {/* P1337: the round — your table, your role, what to talk about. Renders nothing
              until the host starts round 1, and nothing after the evening ends. */}
          {event && roomRecipe.room.rounds && (
            <FlowRoundCard
              event={event}
              self={self}
              roster={roster}
              ended={pastGrace}
              view={viewing === 'table' || viewing === 'compare' ? viewing : 'hidden'}
              onMoment={setMoment}
              onRoundsStarted={setRoundsStarted}
            />
          )}
          {viewing === 'canvas' && canvasTab && !learning && !feedback && self && <CanvasSetupPhoneCard eventId={event.id} event={event} self={self} onShared={setCanvasShared} />}
          {viewing === 'close' && (
            <RoomCloseView
              closeCopy={closeCopy}
              feedbackFinished={feedbackFinished}
              join={offerJoin && member === false && typeof community === 'string' ? { community } : null}
              learnState={learnState}
              onOpenFeedback={openFeedback}
              onLearnFirst={() => openLearn(true)}
            />
          )}
          {showAnswered && step === 'answered' && (
            <div className="flex min-h-12 items-center justify-between gap-3 rounded-xl border border-border bg-card px-4" data-testid="room-principle-folded">
              <button
                type="button"
                onClick={() => setPrincipleOpen(o => !o)}
                aria-expanded={principleOpen}
                aria-label={principleOpen ? t`Hide the Clarity Meeting Principle` : t`Show the Clarity Meeting Principle`}
                className="flex min-h-11 min-w-0 items-center gap-2 text-sm"
              >
                <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', principleOpen && 'rotate-180')} aria-hidden />
                <span
                  data-testid="room-my-opt-in-status"
                  data-opted-in={self?.optedIn ? 'true' : 'false'}
                  className="whitespace-nowrap font-medium"
                >
                  {statusText}
                </span>
              </button>
              {!isFrozen && (
                <button
                  type="button"
                  data-testid="room-change-choice"
                  onClick={handleChangeChoice}
                  disabled={submitting}
                  className="min-h-11 shrink-0 text-sm font-medium text-blue-600 disabled:opacity-50"
                >
                  {/* One quiet line, "Opted in · Change" (founder, 2026-10-05). */}
                  <Trans>Change</Trans>
                </button>
              )}
            </div>
          )}
          {showPrinciple && step !== 'answered' && (
            // Walkthrough 9 (founder's words): the decision, asked at the top.
            <h1 className="pt-2 text-center text-2xl font-semibold leading-tight text-balance" data-testid="room-principle-question">
              {roomRecipe.room.principleQuestion.room}
            </h1>
          )}
          {(showPrinciple ? step !== 'answered' || principleOpen : showAnswered && principleOpen) && (
            <CertificateFrame
              ariaLabel={PRINCIPLE_TITLE}
              title={PRINCIPLE_TITLE}
              kicker={roomRecipe.room.principleKicker}
              balanced={shellBack}
              epigraph={t`We all crave being understood. Let's commit to listen.`}
            >
              <CertificateOathBody sections={sectionsForLevel(PRINCIPLE_LEVEL)} prettyWrap={shellBack} />
            </CertificateFrame>
          )}

          {isFrozen && viewing !== 'close' && (
            <div data-testid="room-frozen-notice" className="rounded-lg border border-border bg-muted p-4 text-sm">
              <Trans>This has closed. Here&apos;s who opted in.</Trans>
            </div>
          )}
        </div>

        {/* Not `sticky`: with forty attendees this column is taller than the viewport, and a
            sticky element taller than the viewport pins its top and puts its own bottom
            permanently out of reach — there is no second scroll container to recover it
            (adversarial review, 2026-08-21). The whole page scrolls instead, which is also
            what the fixed decision bar already assumes. */}
        <div className={cn('mt-6 space-y-6 min-[1600px]:mt-0', ROSTER_COLUMN_CLASS)}>
          {/* Roster card — matches EventDetail.tsx's Participants card (`bg-card
              rounded-xl border border-border shadow-sm p-6`), round 4: the roster reads as
              a right-margin card, not a co-equal column. */}
          {showAnswered && (
          <div data-testid="room-roster" className="bg-card rounded-xl border border-border shadow-sm p-6 space-y-6">
            {roster.length === 0 ? (
              /* The one case a per-group empty state cannot express. The subscription reports
                 [] before its first success, so this branch covers the pre-first-paint moment,
                 a failed first read and a roster that really is empty — and the spec's Risks
                 require each to degrade to readable text (or a skeleton), "never an error state
                 or an empty wall". With every group hiding itself when empty, without this the
                 section would render as nothing at all. P1586 §4: `rosterStatus` tells the three
                 apart, in EventRoomRosterWait. */
              <RosterWait status={rosterStatus} />
            ) : (
              <>
                <RosterGroup title={t`Opted in`} testId="room-roster-in" members={inMembers} count={hostMerged?.in} />
                <RosterGroup title={t`Opted out`} testId="room-roster-out" members={outMembers} count={hostMerged?.out} />
                <RosterGroup title={t`Undecided`} testId="room-roster-undecided" members={undecidedMembers} count={hostMergedUndecided} />
                {undecidedMembers.length === 0 && !hostMergedUndecided && (
                  /* Empty-Undecided is the payoff of this whole feature, not a nothing —
                     it is the moment the facilitator's "move yourself out of undecided" has
                     landed for everyone. Hiding the group per the founder's instruction and
                     saying nothing would render that moment as a heading quietly vanishing,
                     which on a projected screen is indistinguishable from still loading. */
                  <p data-testid="room-roster-all-answered" className="text-sm text-muted-foreground">
                    <Trans>Everyone has answered.</Trans>
                  </p>
                )}
              </>
            )}
            {roomCounts && roomCounts.notHere >= 1 && (
              <p data-testid="room-not-here-line" className="text-sm text-muted-foreground">{hikeNotHereLine(roomCounts.notHere)}</p>
            )}
          </div>
          )}

          {/* Practice Rooms — round 4 reverses the round-2 "leave it where it was!" call
              (founder, confirmed again this round): it now lives in `/meet`, under the
              roster card, not on the event Details page. `granted` (from
              `useEventRoomAccess`) already gates the whole view to signed-in + registered
              callers, so no extra `isLoggedIn` check is needed here — unlike EventDetail.tsx,
              which is reachable by logged-out visitors and gates it explicitly.

              Gated on `!isFrozen`, unlike the roster above: a closed event has no more live
              practice to start, and `/meet` — unlike the old event Details page — is a
              surface people keep open for an event's whole duration, so an ungated render
              here would leave PracticeRooms' 5s poll running indefinitely in any tab left
              open past the freeze boundary (code review, round 4). */}
          {/* P1337: hidden behind a switch (practice-rooms-switch.ts). */}
          {SHOW_PRACTICE_ROOMS && !seated && event && !isFrozen && (
            <PracticeRooms
              eventId={event.id}
              eventSlug={slug ?? event.slug}
              currentUserId={user?.id ?? null}
              currentUserName={user?.name ?? null}
            />
          )}
        </div>
      </div>

      {/* px-0 cancels FixedBottomBar's own p-4 horizontally so BAR_INNER_CLASS can own it —
          that is the only way the bar's contents stay centred on the page at every width.
          Shadow + top fade are what stop the hard cut where scrolling content meets an
          opaque fixed bar reading as clipped content.

          INVARIANT (round 4, founder, twice): the CTA/drawer is centred on the whole
          viewport unconditionally, decoupled from wherever the certificate sits. It no
          longer tracks the certificate column — the panel below is `BAR_INNER_CLASS`
          itself (`mx-auto w-full max-w-2xl px-4`), the same measure the shipped /meet page
          uses, at every width including min-[1600px]. Do not re-couple it to `THREE_COLUMN`
          or `PAGE_CONTAINER` — that coupling is exactly what round 4 reverses.

          At min-[1600px] the bar's own chrome is switched OFF and re-applied to the panel
          below instead. The bar is `fixed inset-x-0`, so its opaque background, border and
          fade span the full width — which under the three-column layout would paint a white
          band straight across the roster during the tall rating step, hiding rows that have
          nothing to do with the decision (this is why `pointer-events` moves to the panel
          alone, not the bar — see below). Below min-[1600px] there is only one column, so
          the full-width bar is correct and nothing changes. */}
      {/* Round 6e: the end of the room's content, for the fade above the pinned bar (useScrolledToEnd). */}
      <div ref={endRef} aria-hidden="true" className="h-px" data-testid="room-content-end" />
      {!isFrozen && !barHidden && showPrinciple && (
        <FixedBottomBar
          ref={setBarRef}
          className={cn(
            // P1542: marks the bar index.css lifts above the phone bottom tabs (the room is in the signed-in shell).
            'room-decision-bar px-0 shadow-[0_-4px_16px_-4px_rgba(0,0,0,0.10)]',
            // Round 6e: a hike's bar uses the shared pinned-footer treatment (taller fade, off at the end, flat on
            // desktop); Clarity Night keeps BAR_FADE_CLASS unchanged.
            shellBack ? cn(PINNED_FADE_CLASS, atEnd && PINNED_FADE_OFF_CLASS, PINNED_FLAT_DESKTOP_CLASS) : BAR_FADE_CLASS,
            // pointer-events-none is NOT cosmetic pairing with the transparency above it:
            // FixedBottomBar is `fixed inset-x-0 z-50`, so at min-[1600px] the now-invisible
            // bar still spans the full width including the roster column and swallows
            // clicks over it — every profile link in the band behind it would be silently
            // dead, with nothing on screen to explain why (adversarial code review,
            // 2026-08-21). Re-enabled on the panel itself below, which is the only part
            // that holds controls.
            'min-[1600px]:border-transparent min-[1600px]:bg-transparent min-[1600px]:shadow-none min-[1600px]:backdrop-blur-none min-[1600px]:before:hidden min-[1600px]:pointer-events-none',
          )}
        >
          {/* Page-centred panel, not the certificate/roster grid — see the INVARIANT comment
              above. `BAR_INNER_CLASS` is the exact measure the shipped /meet page's own
              bar uses (`mx-auto w-full max-w-2xl px-4`), reused directly rather than
              restated, so the two surfaces can never drift apart. */}
          <div className={BAR_INNER_CLASS}>
            <div className={cn(
              'space-y-3',
              // The chrome the bar gave up above, re-applied to this panel alone at
              // min-[1600px]. No negative-margin cancellation here — the previous `-mx-4`
              // existed only to keep the panel's content flush with the certificate's own
              // left edge, and that alignment is exactly what round 4 removes (the panel is
              // self-contained and page-centred, not certificate-relative).
              'min-[1600px]:pointer-events-auto min-[1600px]:rounded-t-xl min-[1600px]:border min-[1600px]:border-b-0 min-[1600px]:border-border min-[1600px]:bg-background/95 min-[1600px]:p-4 min-[1600px]:shadow-[0_-4px_16px_-4px_rgba(0,0,0,0.10)] min-[1600px]:backdrop-blur',
            )}>
              {/* Mounted in EVERY step, with the same testid and data attribute throughout.
                  An earlier build rendered it only once answered, which broke every check
                  of the unanswered state (2026-08-21) — including the one that proves the
                  "membership does not auto-opt-in" non-goal. `data-opted-in` reports SERVER
                  state: since 2026-09-18 the tap writes the answer, so it already reads
                  "true" / "false" during the rating step.

                  The rating step hides it rather than unmounting it, so the attribute stays
                  queryable, and `display:none` takes it out of flow so the bar does not
                  carry a blank line above the card. */}
              <div
                data-testid="room-my-opt-in-status"
                data-opted-in={answered ? (self?.optedIn ? 'true' : 'false') : 'unanswered'}
                className={cn('text-center text-sm text-muted-foreground', !statusText && 'hidden')}
              >
                {statusText}
              </div>

              {writeFailed && (
                <p role="status" className="text-center text-sm font-medium text-destructive">
                  {reconciled ? <><Trans>That didn&apos;t save. Try again.</Trans></> : stuck ? <><Trans>We couldn&apos;t confirm your answer saved.</Trans></> : <><Trans>Reconnecting&hellip;</Trans></>}
                </p>
              )}
              {/* The re-read budget ran out (use-room-write.ts): "Try again" is the only way forward, so it is the filled,
                  full-width button (Button Decision Rules). */}
              {stuck && <Button className="min-h-11 w-full" onClick={retryReconcile} data-testid="room-write-retry"><Trans>Try again</Trans></Button>}

              {step === 'choosing' && (
                /* Founder-annotated "this is nice and simple!" on the shipped /meet's copy
                   of exactly this. Neither pre-selected. The tap writes the answer (2026-09-18),
                   so both are disabled only while that write is in flight — a double tap
                   would otherwise write two history rows. Only one filled control, so
                   P955's one-primary rule holds. */
                <div className="flex w-full gap-2">
                  <Button
                    data-testid="room-opt-in-yes"
                    onClick={() => void handleAnswer(true)}
                    disabled={submitting}
                    size="lg"
                    // Founder 2026-10-26 (reverses round 6c's neutral pair): a hike's Opt in is the primary — the solid blue
                    // pill, 56px like the room's other primaries — and Opt out the outlined secondary at the same size.
                    // Clarity Night keeps its filled Opt in.
                    className={shellBack ? cn(PRIMARY_BUTTON_CLASS, 'flex-1 min-h-14 rounded-full') : cn(PRIMARY_BUTTON_CLASS, 'flex-1')}
                  >
                    <Trans>Opt in</Trans>
                  </Button>
                  <Button
                    data-testid="room-opt-in-no"
                    onClick={() => void handleAnswer(false)}
                    disabled={submitting}
                    size="lg"
                    className={cn(ANSWER_BUTTON_CLASS, 'flex-1', shellBack && 'min-h-14 rounded-full')}
                  >
                    <Trans>Opt out</Trans>
                  </Button>
                </div>
              )}
              {step === 'choosing' && <TranslatedNote />}

              {step === 'rating' && (
                /* The shared card, with the shipped /meet's own overrides: px-2 at mobile
                      trims the card's p-5 (aligning it to the certificate costs 10px of
                      inner width, which pushes the question from four wrapped lines to
                      five), and the CTA wears the certificate navy.

                      `disabled={submitting}` is not optional here. The card's own Submit
                      guards only on "no rating picked", and the shipped page can get away
                      with that because its state flip is synchronous — this one awaits a
                      round trip. (Written when every call inserted a history row, adversarial
                      review 2026-08-21; since 2026-09-18 the rating call writes none, but a
                      double submit still races the refresh.) `handleSubmitRating` also
                      checks the synchronous `inFlight` latch.

                      No cancel control under the card, and the card's own `onBack` is left
                      unpassed so it renders none either. Removed on the founder's
                      instruction, 2026-08-21 ("you invented it"): it was not in the shipped
                      /meet this flow was asked to copy, and it read as a third thing to
                      decide about at the moment the person is being asked for one number.
                      The mis-tap it guarded (Opt in when you meant Opt out) is recoverable
                      without it — submit, then "Change your choice". */
                <>
                {/* P1337 (founder, 2026-10-05): the preparation's host-voiced question and its
                    "host · Your event host" line — the same pieces (host-asks.tsx), not a copy. */}
                {event && <HostAsksLine event={event} className="flex items-center gap-2 px-2 pt-1 sm:px-5" />}
                <ComprehensionRatingCard
                  question={event ? HOST_VOICED_UNDERSTANDING_QUESTION : UNDERSTANDING_QUESTION}
                  onSelect={handleSubmitRating}
                  disabled={submitting}
                  submitLabel={t`Submit`}
                  ctaClassName={cn(PRIMARY_BUTTON_CLASS, 'mt-3 w-full')}
                  className="px-2 sm:px-5"
                  questionClassName="text-lg font-semibold text-center leading-snug"
                />
                </>
              )}

              {step === 'rating' && writeFailed && reconciled && (
                /* The one exit from the card, and ONLY after a failed save (2026-09-18
                   adversarial review). Since the tap now writes the answer, a rating write
                   that keeps failing would otherwise hold the person on this card with no
                   way off it — a reload derives the same step. The founder's 2026-08-21
                   "no cancel under the card" still holds on the normal path. */
                <Button
                  data-testid="room-change-choice"
                  onClick={handleChangeChoice}
                  size="lg"
                  disabled={submitting}
                  className={cn(ANSWER_BUTTON_CLASS, 'w-full')}
                >
                  <Trans>Change your choice</Trans>
                </Button>
              )}

            </div>
          </div>
        </FixedBottomBar>
      )}
      </div>
    </div>
  );
}

/**
 * Round 8b: the room's Learn view. Shows the standard loader while the learning's state is unknown, a retry if the read
 * failed (Codex HIGH 1: never mount the flow on an unknown state — its writes would build on nothing), and from the
 * first successful mount keeps the flow mounted, hidden while another step is shown (Codex HIGH 2: one save queue).
 */
export function LearnInRoom({ active, state, onMounted, render }: {
  active: boolean;
  state: PrepState;
  onMounted: () => void;
  render: () => ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  const ready = !state.loading && !state.error;
  // Round 8c: hidden, the learning makes no sound — every clip in it is paused the moment another step is shown.
  const boxRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (active) return;
    boxRef.current?.querySelectorAll<HTMLMediaElement>('video, audio').forEach((m) => { if (!m.paused) m.pause(); });
  }, [active]);
  useEffect(() => {
    if (ready && !mounted) {
      setMounted(true);
      onMounted();
    }
  }, [ready, mounted, onMounted]);
  if (mounted) return <div ref={boxRef} data-testid="room-learn" className={active ? undefined : 'hidden'}>{render()}</div>;
  if (!active) return null;
  if (state.error) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-10 text-center" data-testid="room-learn-error">
        <p className="text-base text-muted-foreground"><Trans>We could not load the learning.</Trans></p>
        <Button variant="outline" className="mt-4 min-h-11" onClick={() => void state.reload()} data-testid="room-learn-retry"><Trans>Try again</Trans></Button>
      </div>
    );
  }
  return <div data-testid="room-learn-loading"><ClarityContentLoader /></div>;
}
