/**
 * @file RoundCard.tsx
 * @description P1337 §3 — what each person sees, round by round, in the event room. The room page
 * follows the moment (founder walkthrough 4) and the step bar above it (walkthrough 7) says which
 * moment it is — so there is no status line here any more.
 *
 *   - Table (finding it): the table, "Find your table · 0:45" counting down, your role, who is
 *     there with their role letter, and "I'm at table N". Nothing to read yet.
 *   - Compare (seated): the comparison takes the card; the table shrinks to one line ("Table 1 ·
 *     with Haru, Erin"). Header "You and {name}", the set's name, a dropdown to compare with anyone
 *     else in the room, and "Back to the table". No topic mark (walkthrough 7).
 *   - Talking: no timer for the pair — the room clock is on the screen and the phone is theirs to
 *     put away. The observer, who keeps time, gets the countdown on their card. An earlier build
 *     drew a black layer over every phone; the founder removed it ("everybody knows how to
 *     control their phone") — do not bring it back as a default.
 *   - No "did your position move?" (founder walkthrough 5): every change of position is already
 *     kept with its time (point_position_history), so changing your answer on the statement is
 *     the signal; the question only cost a tap.
 *   - No earlier rounds for attendees, during or after the event (founder walkthrough 7); the host
 *     keeps theirs on the host panel.
 *
 * The card stays mounted on every step (it owns the round poll) and reports the moment upward;
 * `view` says which face the page wants shown.
 *
 * THE TAP IS NEVER A GATE (spec Invariants): not tapping changes nothing, and it can be tapped late.
 * "I'm here" is deliberately NOT the label: P1380's arrival check-in already says "I'm here" and
 * means "I arrived at the venue". This tap means "I'm at this table".
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf, follow } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { EMPTY_ROUNDS_STATE, confirmRoundSeat, currentRound, type EventRoundsState } from '@/app/data/event-rounds-service';
import { buildCompareRows } from '@/lib/compare-positions';
import { LIVE_ROLE_LINE, formatClock, liveRole, roundClock, roundTiming, type LiveRole } from '@/lib/round-clock';
import type { SeatRole } from '@/lib/round-grouping';
import { setLabel } from '@/lib/set-labels';
import { nextRoundLabel, roundLabel } from '@/lib/round-numbering';
import type { EventRoomMember, EventRoomSelf } from '@/app/types';
import { roundsPolling, shortName, useEventRounds, useNow } from './use-event-rounds';
import { useTagPositions } from './use-tag-positions';
import { eventTopic } from '../prep/prep-plan';
import { StatementRow, type Person } from '@/app/components/compare/statement-row';
import { PairBadge, RoleBadge } from './RoleBadge';

// The stored role says who speaks first; the pair swap after the first speaker's minutes (liveRole).
const ROLE_LINE: Record<SeatRole, string> = copyOf(() => ({
  first: t`You speak first`,
  second: t`You listen first`,
  observer: t`You observe`,
}));

// No swap at half time: the pair start this way and trade the badges whenever they like.
// P1337 walkthrough 6: a round with no swap assigns no starter — the pair decide.
const ROLE_LINE_UNSPLIT: Record<SeatRole, string> = copyOf(() => ({
  first: t`You two decide who starts`,
  second: t`You two decide who starts`,
  observer: t`You observe`,
}));

// Walkthrough 9 (founder + three UX reviews): each person's job, beside their name — the
// observer protects the conversation, they do not keep time (the host and projector do).
const TASK: Record<LiveRole, string> = copyOf(() => ({
  speaker: t`says what they mean`,
  listener: t`explains it back until the speaker says “yes, that’s it”`,
  observer: t`notices when someone isn’t heard, then leads the close`,
}));
const TASK_YOU: Record<LiveRole, string> = copyOf(() => ({
  speaker: t`say what you mean`,
  listener: t`explain it back until they say “yes, that’s it”`,
  observer: t`notice when someone isn’t heard, then lead the close`,
}));
let TASK_PAIR = follow(() => t`take turns: one says what they mean, the other explains it back`, (words) => { TASK_PAIR = words; });


/** The observer's "Say swap" shows for this long after the first speaker's time ends. */
const SWAP_CUE_MS = 20_000;

/** An <option> holds text only, so this is a string, not an element. */
const youAndLabel = (name: string) => t`You and ${name}`;

function asPerson(member: EventRoomMember | undefined): Person {
  return {
    name: member ? (member.displayName.split(' ')[0] ?? member.displayName) : '?',
    photoUrl: member?.profileAvatarUrl ?? undefined,
    avatarColor: member?.profileAvatarColor ?? undefined,
    hasPledged: member?.profileHasPledged ?? false,
  };
}

function Face({ member }: { member: EventRoomMember | undefined }) {
  return (
    <GravatarAvatar
      name={member?.displayName ?? '?'}
      photoUrl={member?.profileAvatarUrl ?? undefined}
      avatarColor={member?.profileAvatarColor ?? undefined}
      isPledger={member?.profileHasPledged ?? false}
      size="sm"
    />
  );
}

/** What the room page needs to know to place the step bar. */
export interface RoundMoment {
  /** Seated at a table in the round on now. */
  seated: boolean;
  /** Past finding the table: tapped "I'm at table N", or the talking has begun. */
  atTable: boolean;
  /** The host ended the rounds (no round on now, at least one behind). */
  eveningOver: boolean;
  /** A round is on now. It keeps the room open past the clock's close (walkthrough 9). */
  live: boolean;
  /** Before a round, or sitting this one out: the Table step shows what comes next. */
  waiting: boolean;
  /** P1529 H3 (the mastermind): a next-version card is waiting in Table, so Feedback says so. Absent in every other flow. */
  nextVersionOffered?: boolean;
}

const firstWord = (name: string | undefined) => (name ? name.split(' ')[0] ?? name : '?');

export function RoundCard({
  eventId,
  statementTag,
  eventTitle,
  self,
  roster,
  ended = false,
  view,
  onMoment,
}: {
  eventId: string;
  statementTag: string | null | undefined;
  /** Names the event's statement set ("AI and your ikigai", not #tag). */
  eventTitle?: string;
  self: EventRoomSelf | null;
  roster: EventRoomMember[];
  /** After the event: no live round, nothing to show. */
  ended?: boolean;
  /** Which face to show: the table, the comparison, or nothing (another step is on screen — the
   * "you join the next round" line still shows for someone not seated). */
  view: 'table' | 'compare' | 'hidden';
  onMoment?: (moment: RoundMoment) => void;
}) {
  useLanguage();
  // `ended` is the clock's close (event start + grace). A round the host is still running
  // outlives it: keep polling while one is on, so the room stays open until the host ends it
  // (walkthrough 9 — a demo's phone closed mid-round while the host screen ran on).
  // Past the close, a phone on Close still watches for the host's Reopen (P1429 A3).
  const [liveSeen, setLiveSeen] = useState(false);
  const [rounds, setRounds] = useState<EventRoundsState>(EMPTY_ROUNDS_STATE);
  const polling = roundsPolling({ ended, liveSeen, state: rounds, now: Date.now() });
  const { state, refresh } = useEventRounds(eventId, !!self, polling.active, polling);
  useEffect(() => { setRounds(state); }, [state]);
  const round = currentRound(state);
  const live = !!round;
  useEffect(() => { setLiveSeen(live); }, [live]);
  const seats = round ? state.seatsByRound.get(round.id) ?? [] : [];
  const mine = self ? seats.find(s => s.id === self.id) : undefined;
  const table = mine ? seats.filter(s => s.table === mine.table) : [];
  const first = table.find(s => s.role === 'first');
  const second = table.find(s => s.role === 'second');
  const hasObserver = seats.some(s => s.role === 'observer');

  const now = useNow(!!round);
  const timing = round ? roundTiming(round) : null;
  const clock = round && timing ? roundClock(round.startedAt, now, hasObserver, timing) : null;
  const split = timing?.split ?? true;
  const phase = clock?.phase ?? 'seating';

  const seated = !!round && !!mine;
  const atTable = seated && (!!mine?.confirmedAt || phase !== 'seating');
  const eveningOver = !ended && !round && state.rounds.length > 0;
  const waiting = !seated && !eveningOver && !(ended && !live);
  useEffect(() => {
    onMoment?.({ seated, atTable, eveningOver, live, waiting });
  }, [onMoment, seated, atTable, eveningOver, live, waiting]);

  const member = (id: string | undefined) => roster.find(m => m.id === id);
  const firstMember = member(first?.id);
  const secondMember = member(second?.id);
  const selfMember = member(self?.id);
  const isPairSpeaker = !!mine && mine.role !== 'observer';
  const partner = mine?.role === 'first' ? secondMember : mine?.role === 'second' ? firstMember : undefined;

  // "Compare with" (walkthrough 7): anyone else in the room with a profile. '' = your table's
  // default — your partner, or for the observer the pair. Cleared when the seat changes.
  const [withId, setWithId] = useState('');
  const seatKey = round && mine ? `${round.id}:${mine.table}` : '';
  useEffect(() => {
    setWithId('');
  }, [seatKey]);
  const chosen = withId ? member(withId) : undefined;

  const leftMember = chosen ? selfMember : isPairSpeaker ? selfMember : firstMember;
  const rightMember = chosen ? chosen : isPairSpeaker ? partner : secondMember;
  const meInFirstPerson = !!chosen || isPairSpeaker;

  const profiles = [firstMember?.profileId, secondMember?.profileId, self?.profileId, chosen?.profileId].filter(
    (p): p is string => !!p,
  );
  // "Match on #tag": a round grouped on another tag talks about that tag's statements.
  const roundTag = round?.matchTag ?? statementTag;
  const positions = useTagPositions(roundTag, profiles);
  const language = useLanguage();
  const rows = useMemo(() => {
    const a = leftMember?.profileId ? positions.byProfile.get(leftMember.profileId) : undefined;
    const b = rightMember?.profileId ? positions.byProfile.get(rightMember.profileId) : undefined;
    return a && b ? buildCompareRows(positions.statements, a, b) : [];
  }, [positions, leftMember, rightMember, language]);

  const [confirming, setConfirming] = useState(false);

  if (!self) return null;

  if (!round || !mine) {
    // Walkthrough 9: waiting lives on the Table step, not inside Principle — a card that says
    // what comes next and keeps the rule in view (founder + three UX reviews).
    // Only on Table: while the principle is still unanswered, nothing sits above its question
    // (founder walkthrough 9) — answering moves you to Table, where this card waits.
    if (!waiting || view !== 'table') return null;
    return (
      <section className="rounded-xl border border-border bg-card p-5" data-testid="round-card-waiting">
        <h2 className="text-xl font-semibold">
          {/* A Demo (the host chose who sits) seats only the chosen; everyone else watches. It is not
              counted: the round after it is Round 1 (P1430). */}
          {!round
            ? t`${nextRoundLabel(state.rounds, false)} starts soon`
            : round.showcase
              ? t`Demo · You watch`
              : t`${roundLabel(state.rounds, round)} · You join the next round`}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {!round ? t`The host starts it. Your table and role appear here.` : t`Your table appears here when the next round starts.`}
        </p>
        <p className="mt-4 rounded-lg bg-muted px-4 py-3 text-sm" data-testid="round-card-waiting-rule">
          <Trans>At the table: say what you mean; listen, then explain it back until they say &ldquo;yes, that&rsquo;s it&rdquo;.</Trans>
        </p>
      </section>
    );
  }
  if (view === 'hidden') return null;

  const talking = phase !== 'seating' && phase !== 'over';
  const isSpeaker = mine.role !== 'observer';
  const roleLine =
    phase === 'over'
      ? t`Time’s up`
      : talking
        ? !split && isSpeaker
          ? t`You talk`
          : LIVE_ROLE_LINE[liveRole(mine.role, phase)]
        : (split ? ROLE_LINE : ROLE_LINE_UNSPLIT)[mine.role];
  const setName = roundTag
    ? setLabel(roundTag, statementTag && eventTitle ? { [statementTag]: eventTopic(eventTitle) } : null)
    : null;
  const iHaveNone =
    !!self.profileId && positions.statements.length > 0 && !positions.byProfile.get(self.profileId)?.size;
  const othersInRoom = roster.filter(
    m => m.profileId && m.id !== self.id && m.id !== (isPairSpeaker ? partner?.id : undefined),
  );

  const onConfirm = async () => {
    setConfirming(true);
    try {
      await confirmRoundSeat(round.id);
      await refresh();
    } catch {
      /* not a gate — nothing to tell them */
    } finally {
      setConfirming(false);
    }
  };

  // Walkthrough 9: everyone at the table sees who speaks now and the time left (the reviews found
  // speakers had no sense of time). The observer keeps the "Say swap" cue and leads the close.
  const isObserver = mine.role === 'observer';
  const observerClock = talking && clock && (
    <div
      className="mt-3 rounded-lg bg-muted px-4 py-2 text-center"
      data-testid={isObserver ? 'round-observer-clock' : 'round-phase'}
    >
      <p className="text-sm text-muted-foreground">
        {clock.phase === 'first' && !split
          ? t`They talk`
          : clock.phase === 'first'
            ? t`${shortName(firstMember?.displayName ?? '')} speaks`
            : clock.phase === 'second'
              ? t`${shortName(secondMember?.displayName ?? '')} speaks`
              : isObserver ? t`Your turn: lead the close` : t`The observer leads the close`}
      </p>
      {isObserver && clock.phase === 'second' && clock.phaseElapsedMs < SWAP_CUE_MS ? (
        <p className="mt-1 text-4xl font-semibold" data-testid="round-observer-swap">
          <Trans>Say &ldquo;swap&rdquo;</Trans>
        </p>
      ) : (
        <p className="mt-0.5 text-3xl font-semibold tabular-nums">{formatClock(clock.phaseRemainingMs)}</p>
      )}
    </div>
  );

  // Who sits here and what each does — on Table and, compact, at the top of Compare (walkthrough 9:
  // the role reminder stays while the positions are open). Faces: what you look for walking over.
  // Compact on Compare (founder walkthrough 9): letters and names only — who speaks, who listens.
  const roleStrip = (compact: boolean) => compact ? (
    <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1" data-testid="round-card-mates">
      {table.map(s => {
        const isMe = s.id === mine.id;
        const pair = !split && s.role !== 'observer';
        return (
          <li key={s.id} className="flex items-center gap-1.5 text-sm" data-me={isMe || undefined}>
            {pair ? <PairBadge className="h-5 w-5 text-xs" /> : <RoleBadge role={liveRole(s.role, phase)} className="h-5 w-5 text-xs" />}
            <span className={isMe ? 'font-semibold' : 'font-medium'}>{isMe ? t`You` : shortName(member(s.id)?.displayName ?? '—')}</span>
          </li>
        );
      })}
    </ul>
  ) : (
    <ul className="mt-3 space-y-2" data-testid="round-card-mates">
      {table.map(s => {
        const isMe = s.id === mine.id;
        const live = liveRole(s.role, phase);
        const pair = !split && s.role !== 'observer';
        const task = pair ? TASK_PAIR : (isMe ? TASK_YOU : TASK)[live];
        return (
          <li key={s.id} className="flex items-start gap-2.5" data-me={isMe || undefined}>
            {pair ? <PairBadge className="h-7 w-7 shrink-0 text-base" /> : <RoleBadge role={live} className="h-7 w-7 shrink-0 text-base" />}
            <Face member={member(s.id)} />
            <span className="min-w-0 flex-1 text-sm leading-snug">
              <span className="font-medium">{isMe ? t`You` : shortName(member(s.id)?.displayName ?? '—')}</span>
              {/* Founder walkthrough 4-5: opted-out people sit and talk like everyone else, and
                  are not bound to give a number — their table-mates see it here, so nobody asks. */}
              {!isMe && member(s.id)?.optedIn === false && (
                <span className="text-xs text-muted-foreground" data-testid="round-card-opted-out"> <Trans>· opted out</Trans></span>
              )}
              <span className="block text-xs text-muted-foreground" data-testid="round-card-task">{task}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );

  if (view === 'compare') {
    const defaultLabel = isPairSpeaker
      ? t`You and ${firstWord(partner?.displayName)}`
      : t`${firstWord(firstMember?.displayName)} and ${firstWord(secondMember?.displayName)}`;
    const chosenLabel = chosen ? t`You and ${firstWord(chosen.displayName)}` : defaultLabel;
    return (
      <section data-testid="round-card" data-role={mine.role} data-view="compare">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground" data-testid="round-card-table-line">
          <Trans>Table {mine.table}</Trans>
        </p>
        {roleStrip(true)}
        {observerClock}
        {/* Walkthrough 8: one header — the dropdown names who you compare with (your table first,
            so a wrong pick is one tap back); the step bar's "Table" is the way back. */}
        {othersInRoom.length > 0 ? (
          <select
            aria-label={t`Compare with`}
            className="mt-3 min-h-11 w-full rounded-lg border border-border bg-background px-3 text-lg font-semibold"
            value={withId}
            onChange={e => setWithId(e.target.value)}
            data-testid="round-compare-with"
          >
            <option value="">{defaultLabel}{isPairSpeaker ? '' : t` (your table)`}</option>
            {othersInRoom.map(m => (
              <option key={m.id} value={m.id}>
                {youAndLabel(shortName(m.displayName))}
              </option>
            ))}
          </select>
        ) : (
          <h2 className="mt-3 text-lg font-semibold break-words" data-testid="round-compare-title">{chosenLabel}</h2>
        )}
        {/* Walkthrough 9: the set's name only when the host matched on a set other than the event's. */}
        {setName && roundTag !== statementTag && (
          <p className="mt-1 text-sm text-muted-foreground break-words" data-testid="round-compare-set">{setName}</p>
        )}
        <div className="mt-3 rounded-xl bg-muted/70 p-3" data-testid="round-card-topics">
          {rows.length > 0 ? (
            <ul className="space-y-4" data-testid="round-card-rows">
              {rows.map(row => (
                <StatementRow
                  key={row.pointId}
                  row={row}
                  me={asPerson(leftMember)}
                  them={asPerson(rightMember)}
                  meInFirstPerson={meInFirstPerson}
                  compact
                />
              ))}
            </ul>
          ) : iHaveNone && meInFirstPerson && roundTag ? (
            <Link
              to={`/stake/${encodeURIComponent(roundTag)}`}
              className="inline-flex min-h-10 items-center text-sm font-medium text-blue-600"
              data-testid="round-card-add-positions"
            >
              <Trans>Add your positions on {setName}</Trans>
            </Link>
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="round-card-no-rows">
              {setName ? t`Nothing on ${setName} answered by both yet.` : t`No statements for this round.`}
            </p>
          )}
        </div>
      </section>
    );
  }

  return (
    <section
      className="rounded-xl border border-blue-200 bg-card p-4 shadow-sm"
      data-testid="round-card"
      data-role={mine.role}
      data-view="table"
    >
      <h2 className="text-3xl font-semibold" data-testid="round-card-table">
        <Trans>Table {mine.table}</Trans>
      </h2>
      {/* Walkthrough 7: the finding minute counts down inside the card. */}
      {phase === 'seating' && clock && (
        <p className="mt-1 text-base font-medium tabular-nums" data-testid="round-card-find">
          {mine.confirmedAt ? t`At table ${mine.table}` : t`Find your table`} · {formatClock(clock.phaseRemainingMs)}
        </p>
      )}
      <p className="mt-1 text-sm text-muted-foreground" data-testid="round-card-role">{roleLine}</p>
      {observerClock}
      {/* Faces, not only names: this is what you look for walking across the room. The same
          S / L / O letters as the printed card on the table. */}
      {roleStrip(false)}
      {self.optedIn && isSpeaker && (
        <p className="mt-3 text-sm" data-testid="round-card-rule">
          <Trans>Hear the number before you disagree.</Trans>
        </p>
      )}

      {mine.confirmedAt ? (
        phase !== 'seating' && (
          <p className="mt-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="round-card-confirmed">
            <Check className="h-4 w-4 text-green-600" /> <Trans>At table {mine.table}</Trans>
          </p>
        )
      ) : phase !== 'over' && (
        <Button
          type="button"
          className="mt-4 h-auto w-full min-h-12 whitespace-normal py-3 text-base bg-blue-500 hover:bg-blue-700 text-white"
          onClick={() => void onConfirm()}
          disabled={confirming}
          data-testid="round-card-confirm"
        >
          <Trans>We&rsquo;re seated — show our positions</Trans>
        </Button>
      )}
    </section>
  );
}
