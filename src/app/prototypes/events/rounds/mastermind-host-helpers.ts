/**
 * @file mastermind-host-helpers.ts
 * @description P1529 §1, §3, §4, §7: the host screen's and the projector's words and small rules for the sales
 * mastermind, apart from any component. Every sentence here is a draft: [FOUNDER DECISION: copy]. Host copy names a
 * Clarity Canvas owner, their peer and an observer (D12), and names people, not "someone".
 */
import { copyOf, follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { MastermindPerson, RecordingState } from '@/app/data/event-mastermind-service';
import type { RoundMinutes } from '@/app/data/event-rounds-service';
import type { RoundPhase } from '@/lib/round-clock';
import type { SeatingProblem } from '@/lib/mastermind-seating-check';
import type { Seat, SeatRole } from '@/lib/round-grouping';
import type { EventFlow } from '../series-recipes';
import { displayRoundNo, nextDisplayNo, nextRoundLabel, roundLabel, type NumberedRound } from '@/lib/round-numbering';

export const MASTERMIND_FLOW: EventFlow = 'sales-mastermind';

/** [FOUNDER DECISION: copy] The row's label and the three flow names as the host sees them. */
export let FLOW_ROW_LABEL = follow(() => t`Event flow`, (words) => { FLOW_ROW_LABEL = words; });
export const FLOW_NAMES: Record<EventFlow, string> = copyOf(() => ({
  'clarity-night': t`Clarity Night`,
  'social-hike': t`Clarity Hike`,
  'sales-mastermind': t`Sales Mastermind`,
}));

/**
 * A Sales Mastermind round has two parts (UAT 2026-11-13 (b), renamed (c) G2): Discussion (20 minutes, the owner and the peer in one block, no swap at half
 * time) then Observer feedback (3). No finding-the-table part and no silent reading part: both are stored as 0, so the server's columns and
 * every clock keep one shape. The talk is stored as `speakerS` x 2 (host_start_round writes the same seconds into first_s and
 * second_s; a no-split round adds them), so 600 s is a 20-minute discussion.
 */
export const MASTERMIND_MINUTES: RoundMinutes = { seatingS: 0, speakerS: 600, observerS: 180, readingS: 0 };
/** Version of the stored mastermind minutes: bump when the defaults change, so minutes a host saved earlier are not kept. */
export const MASTERMIND_MINUTES_VERSION = 5;
/** Pure: saved host settings without mastermind minutes that were stored under an older version (Clarity Night's are untouched). */
export function dropStaleMastermindMinutes<T extends { mastermindMinutes?: unknown; mastermindMinutesV?: number }>(saved: T): T {
  if (saved.mastermindMinutesV === MASTERMIND_MINUTES_VERSION) return saved;
  const { mastermindMinutes: _stale, ...rest } = saved;
  // Stamped current, so a later save and reload keep the minutes saved after this drop.
  return { ...rest, mastermindMinutesV: MASTERMIND_MINUTES_VERSION } as T;
}
export const MASTERMIND_GROUP_SIZE = 4;

/** [FOUNDER DECISION: copy] The host grid's columns in this flow (the Clarity Night grid says Speaker 1 and 2). */
export const COLUMN_LABELS: Record<SeatRole, string> = copyOf(() => ({ first: t`Clarity Canvas owner`, second: t`Peer`, observer: t`Observer` }));

/** [FOUNDER DECISION: copy, proposed] The part of the round the projector names beside the time left ("Discussion · 12:30 left"). Founder 2026-11-13 (c) G2: "Discussion", not "Talk". */
export const SCREEN_PART_NAME: Record<Exclude<RoundPhase, 'over'>, string> = copyOf(() => ({
  // Only rounds saved before the two-part change can still be in these two; they keep their own names.
  seating: t`Find your table`, reading: t`Reading`, first: t`Discussion`, second: t`Discussion`, observer: t`Observer feedback`,
}));

/** This flow's name for a round, built from the counted round number: "Discussion round 2" (a Demo keeps its name). Clarity Night keeps `roundLabel`. */
export function discussionRoundLabel(rounds: readonly NumberedRound[], round: NumberedRound): string {
  const n = displayRoundNo(rounds, round);
  return n === null ? t`Demo` : t`Discussion round ${n}`;
}

/** The same for the round about to start. */
export function nextDiscussionRoundLabel(rounds: readonly NumberedRound[], demo: boolean): string {
  const n = nextDisplayNo(rounds, demo);
  return n === null ? t`Demo` : t`Discussion round ${n}`;
}

/** The two round-naming functions of a flow: the mastermind says "Discussion round N", every other flow "Round N". */
export function roundNames(mastermind: boolean) {
  return mastermind
    ? { name: discussionRoundLabel, next: nextDiscussionRoundLabel }
    : { name: roundLabel, next: nextRoundLabel };
}

/** The host's minutes rows: the mastermind names them "Discussion round" and "Observer feedback"; other flows keep their own labels. */
export function minuteRowLabel(mastermind: boolean, key: string, oneTalk: boolean, fallback: string): string {
  if (mastermind) return key === 'speakerS' ? t`Discussion round` : key === 'observerS' ? t`Observer feedback` : fallback;
  return oneTalk ? t`Talk` : fallback;
}

/** The round's first minutes cannot have words: a table is only said to be silent after them. */
export const SILENT_TABLE_GRACE_MS = 5 * 60_000;

// ── The flow row (§1) ───────────────────────────────────────────────────────────────────────────────────────────────

/** [FOUNDER DECISION: copy] The Undo line after a switch. */
export const flowChangedLine = (flow: EventFlow): string => t`Event flow is now ${FLOW_NAMES[flow]}.`;
export let FLOW_UNDO = follow(() => t`Undo`, (words) => { FLOW_UNDO = words; });
/** The server's own words are shown; this only says what failed. */
export const flowRefusedLine = (message: string): string => t`The event flow was not changed: ${singular(message)}`;
/** The server's count line (English, shown only on an English screen) says "1 registered people have"; one person is "1 registered person has". */
const singular = (message: string): string => message.replace(/^1 registered people have /, '1 registered person has '); // i18n-ignore: the server's English

/**
 * The waiting list re-reads when this changes: the profile ids on the list, in list order. A host-state poll with the same people
 * waiting gives the same key, so it costs no extra request (spec Cost Budget: no separate waiting-list poll).
 */
export function waitingSetKey(people: MastermindPerson[]): string {
  return people
    .filter(p => p.waitingPosition !== null)
    .sort((a, b) => (a.waitingPosition as number) - (b.waitingPosition as number))
    .map(p => p.profileId)
    .join(',');
}

/** One line in place of the observer switch and Mark out while a seating preview is open (the preview would go stale under them). */
export let PREVIEW_LOCK_LINE = follow(() => t`Close the seating preview to change who observes.`, (words) => { PREVIEW_LOCK_LINE = words; });

// ── Observers (§3) ──────────────────────────────────────────────────────────────────────────────────────────────────

/** D5: a person is a participant when their canvas is shared and the host has not said observer. */
export function isObserver(person: MastermindPerson | undefined): boolean {
  return !person || !person.canvasShared || person.observerOverride === true;
}

/** [FOUNDER DECISION: copy] What is missing when the server refuses to make someone a participant. */
export function observerRefusal(person: MastermindPerson | undefined, name: string): string {
  if (person?.canvasName) {
    return t`${name} chose a Clarity Canvas but has not published and shared it with this event yet. They can do that in the event room, then you can switch them.`;
  }
  return t`${name} has no Clarity Canvas shared with this event yet. They can make and share one in the event room, then you can switch them.`;
}

/** D24: the reason shown under a person the server will not seat, in the people list. */
export let NOT_REGISTERED_LINE = follow(() => t`Not registered for this event. They cannot be seated.`, (words) => { NOT_REGISTERED_LINE = words; });
/** A person is unregistered only when the server said so; a person with no state yet is not judged. */
export const isUnregistered = (person: MastermindPerson | undefined): boolean => person?.registered === false;

/** [FOUNDER DECISION: copy] One short line per person under the name. */
export function canvasLine(person: MastermindPerson | undefined): string {
  const shown = person?.canvasTitle || person?.canvasName;
  if (person?.canvasShared) return shown ? t`Clarity Canvas shared: ${shown}` : t`Clarity Canvas shared`;
  if (person?.canvasName) return t`Clarity Canvas chosen, not shared yet`;
  return t`No Clarity Canvas yet`;
}

// ── Recording (§7) ──────────────────────────────────────────────────────────────────────────────────────────────────

/** [FOUNDER DECISION: copy] */
export const RECORDING_WORDS: Record<RecordingState, string> = copyOf(() => ({
  off: t`Recording off`,
  silent: t`Recording on, no words yet`,
  words: t`Words arriving`,
}));

/** Tables whose seated people have no words arriving, once the round's reading time is over. Sorted table numbers. */
export function silentTables(
  seats: Seat[],
  wordsArriving: (memberId: string) => boolean,
  talkStartedMs: number,
  now: number,
): number[] {
  if (now - talkStartedMs < SILENT_TABLE_GRACE_MS) return [];
  const byTable = new Map<number, boolean>();
  for (const s of seats) byTable.set(s.table, (byTable.get(s.table) ?? false) || wordsArriving(s.id));
  return [...byTable].filter(([, words]) => !words).map(([no]) => no).sort((a, b) => a - b);
}

// ── Seating (§4): every rule the plan could not meet, named ────────────────────────────────────────────────────────

/** [FOUNDER DECISION: copy] One plain sentence per broken rule, with people's names. */
export function describeProblem(p: SeatingProblem, name: (id: string) => string): string {
  switch (p.rule) {
    case 'repeat-partner': return t`${name(p.people[0])} and ${name(p.people[1])} have already been peers tonight.`;
    case 'previous-session-partner': return t`${name(p.people[0])} and ${name(p.people[1])} were peers in the previous session.`;
    case 'owns-once': {
      const person = name(p.person);
      const rounds = p.part === 'first' ? '1-2' : '3-4';
      return t`${person} won't get a turn as Clarity Canvas owner in rounds ${rounds}.`;
    }
    case 'owns-twice': {
      const person = name(p.person);
      const rounds = p.part === 'first' ? '1-2' : '3-4';
      return t`${person} would be the Clarity Canvas owner a second time in rounds ${rounds}.`;
    }
    case 'observes-twice': return t`${name(p.person)} would observe a second time.`;
    case 'unseated': return t`${name(p.person)} has no seat in this round.`;
    case 'owner-without-canvas':
      return t`${name(p.person)} would be a Clarity Canvas owner without a Clarity Canvas shared with this event. The host may still start.`;
    case 'too-few-canvases':
      return p.canvases < 2
        ? t`Fewer than two Clarity Canvases are shared with this event. Tables are seated anyway; a Clarity Canvas owner may have no canvas yet.`
        : t`Only ${p.canvases} Clarity Canvases are shared. The format works from 5, so some peers will repeat.`;
  }
}

/** [FOUNDER DECISION: copy] Which grid is which while the next round is previewed beside the one running. */
export const tablesNowTitle = (round: string): string => t`${round}: tables now`;
export const tablesProposedTitle = (round: string): string => t`${round}: proposed tables`;

/** [FOUNDER DECISION: copy] After a manual swap only this round is re-checked. */
export let SWAP_RECHECK_NOTE = follow(() => t`Checked again after your swap. Later rounds are not re-checked.`, (words) => { SWAP_RECHECK_NOTE = words; });
export let PLAN_OK_LINE = follow(() => t`This seating breaks no rule.`, (words) => { PLAN_OK_LINE = words; });
/** [FOUNDER DECISION: copy] Shown when the previous session's peers could not be read, so "no rule broken" is never read as "checked". */
export let PREVIOUS_UNREAD = follow(() => t`Could not read the previous session's peers, so repeats from it are not checked. Trying again.`, (words) => { PREVIOUS_UNREAD = words; });
export let PLAN_NOT_READY = follow(() => t`Still reading who has a Clarity Canvas. Try again in a moment.`, (words) => { PLAN_NOT_READY = words; });

/**
 * The server's refusal of an owner without a canvas, or of a person who is not registered (D24), with the person's name that it
 * puts in DETAIL. Null: not one of those refusals.
 */
export function seatGuardRefusal(error: unknown): string | null {
  const e = error as { message?: unknown; details?: unknown } | null;
  const message = typeof e?.message === 'string' ? e.message : '';
  if (!/Clarity Canvas owner needs a canvas|not registered for this event/i.test(message)) return null;
  const who = typeof e?.details === 'string' && e.details ? ` (${e.details})` : '';
  return t`Not saved: ${message}${who}. Swap them out and try again.`;
}

/** [FOUNDER DECISION: copy, proposed] The server's refusal (errcode 54000) of a minute past a part's maximum. Null: not that refusal. */
export let EXTEND_LIMIT_LINE = follow(() => t`This round can’t be extended further.`, (words) => { EXTEND_LIMIT_LINE = words; });
export function extendRefusal(error: unknown): string | null {
  const e = error as { code?: unknown; message?: unknown } | null;
  return e?.code === '54000' || (typeof e?.message === 'string' && /cannot be extended further/i.test(e.message)) ? EXTEND_LIMIT_LINE : null;
}

/** [FOUNDER DECISION: copy] D17: the mark on a person whose canvas is shared and who has not owned a table yet, and its hint. One
 * source for the people list and the table tile. */
export let READY_LABEL = follow(() => t`Ready`, (words) => { READY_LABEL = words; });
export let READY_HINT = follow(() => t`Their Clarity Canvas is shared and they have not owned a table yet. Setting up the next round seats them.`, (words) => { READY_HINT = words; });

// ── The principle's opt-out: a mark, never a rule (UAT 2026-11-13 (d), H1) ──────────────────────────────────────────

/** [FOUNDER DECISION: copy, proposed] The small host-screen mark beside a person who opted out of the Clarity Meeting Principle. */
export let OPTED_OUT_MARK = follow(() => t`opted out`, (words) => { OPTED_OUT_MARK = words; });

/**
 * [FOUNDER DECISION: copy, proposed] The one line under the proposed tables when someone who opted out sits as Clarity Canvas owner or peer
 * ("Kira opted out of the principle."). Null when nobody does. Names are the caller's (first names). Observers are not named: the
 * principle's roles are the owner's and the peer's.
 */
export function optedOutLine(names: string[]): string | null {
  if (names.length === 0) return null;
  const who = names.length === 1 ? names[0]! : t`${names.slice(0, -1).join(', ')} and ${names[names.length - 1]!}`;
  return t`${who} opted out of the principle.`;
}

/** The people seated as owner or peer who opted out, in seat order. Pure. */
export function optedOutSeated(seats: readonly Seat[], optedOut: (memberId: string) => boolean): string[] {
  return seats.filter(s => s.role !== 'observer' && optedOut(s.id)).map(s => s.id);
}
