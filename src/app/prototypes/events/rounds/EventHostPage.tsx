/**
 * @file EventHostPage.tsx
 * @description P1337 §6 — `/events/:slug/host`, the host panel. Reached by the event page's Host
 * tab (P1430; shown to the host only); gated on being the event's host (events.host_id), never on
 * is_admin. Hiding the tab is display only — this route's gate is the real check.
 *
 * P1430: Start / Next round first PROPOSES the tables (RoundPreview); nothing is saved until
 * "Start now". The host-picked round (showcase) is the Demo and is not counted — names come from
 * src/lib/round-numbering.ts on every surface.
 *
 * The host is standing, one-handed, in a dim room with people waiting. Two actions per round:
 * ring the (physical) bell, press the one button. Everything else is optional — swap two people
 * by hand, undo, regroup, mark someone out.
 *
 * Two views from one route:
 *   - default: the host panel — the people (tables, next round, out) and the controls (clock ·
 *     the one button · settings). On a desktop the people fill the left, the controls the right.
 *     Each tile also carries the host-only marks: prepared, recording volunteer and their mic,
 *     and whether their transcription is live right now.
 *   - `?view=screen`: the projector — round, clock, the round's parts in proportion, and every
 *     table with role cards and faces, scaled to fit one screen from 6 people to 40. No marks:
 *     who prepared or records is the host's business, not the room's.
 *
 * The grouping is computed HERE, on the host's device (src/lib/round-grouping.ts), and written
 * through host-only RPCs. Seed = event id, so pressing Regroup with nothing changed gives the
 * same tables back.
 *
 * The override control is variant A, confirmed by the founder on a phone (prototype
 * /tree/host-controls): tap a name, tap who it trades with; a committed trade leaves an
 * "Undo X ↔ Y". The same tap offers Out / Back in: the founder folded the separate "who's here"
 * list into the grid, so every person appears once — at a table, in "Next round", or in "Out".
 * Adding someone needs no control at all — opening the event room puts them in the pool.
 *
 * Roles are columns, not labels on every tile (founder: "if the first column is always speaker
 * and the second listener … mark it the right way"): a header with the printed cards' S / L / O,
 * which trades S and L when the speakers swap.
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf } from '@/i18n/copy';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bell, BellOff, Check, ChevronDown, MapPin, Mic, Minus, Monitor, Plus, Shuffle, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { cn } from '@/lib/utils';
import { useAuth } from '@/auth';
import { useEventRoomAccess } from '../components/EventRoomAccess';
import { subscribeToRoomRoster } from '@/app/data/event-room-service';
import { getPrepHostView, type HostPrepRow } from '@/app/data/event-prep-service';
import {
  MAX_ROUNDS,
  ROUNDS_PER_EVENING,
  ROUNDS_POLL_MS,
  currentRound,
  getRoundPresence,
  getTranscribingNow,
  hostExtendRound,
  hostSetRoundPresence,
  hostSetRoundSeats,
  hostShortenRound,
  hostEndRounds,
  hostResetRounds,
  roundExists,
  hostStartRound,
  getRoundSeatKeys,
  seatKeys,
  DEFAULT_ROUND_MINUTES,
  type EventRound,
  type RoundMinutes,
  type RoundPresence,
  type RoundSeat,
} from '@/app/data/event-rounds-service';
import {
  DEFAULT_TOGGLES,
  groupNextRound,
  pairGap,
  seatLate,
  swapSeats,
  type GroupingToggles,
  type Seat,
  type SeatRole,
} from '@/lib/round-grouping';
import {
  formatClock,
  liveRole,
  roundClock,
  roundTiming,
  type RoundPhase,
} from '@/lib/round-clock';
import type { EventRoomMember } from '@/app/types';
import { MIC_HINTS, PREPARED_COPY,optInsByProfile, prepMarksByProfile, type PrepMarkState } from '../prep/PrepMarks';
import { firstName, shortName, useEventRounds, useNow } from './use-event-rounds';
import { numericPositions, useTagPositions } from './use-tag-positions';
import { PairBadge, RoleBadge } from './RoleBadge';
import { TableCompareView } from './TableCompareView';
import { SCREEN_CARD_MAX_EM, SCREEN_GAP, SCREEN_HEADER, SCREEN_PAD, screenLayout } from '@/lib/round-screen-layout';
import { FIXED_TOPIC_TAGS, getEventTopicTags } from '@/app/data/event-topic-tags';
import { knownSetTags, setLabel } from '@/lib/set-labels';
import { eventTopic } from '../prep/prep-plan';
import { countedRounds, nextRoundLabel, roundLabel } from '@/lib/round-numbering';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { ClockNumber, PhaseStrip, groupByTable, useBell, useClock, useRoundBell, useViewport, Avatar, tableSeats } from './host-screen-parts';
import { EventFlowRow } from './EventFlowRow';
import { MastermindPeople, MastermindWarning, RecordingMark, SilentTablesBanner } from './MastermindHostPanel';
import { EventWaitlistList } from '../components/EventWaitlistList';
import { MastermindPreviewNotes } from './MastermindPreviewNotes';
import { MastermindScreen } from './MastermindScreen';
import { useHostFlow, useMastermindHost } from './use-mastermind-host';
import { COLUMN_LABELS, MASTERMIND_FLOW, SCREEN_PART_NAME, MASTERMIND_GROUP_SIZE, MASTERMIND_MINUTES, MASTERMIND_MINUTES_VERSION, dropStaleMastermindMinutes, minuteRowLabel, roundNames, OPTED_OUT_MARK, extendRefusal, seatGuardRefusal, silentTables, tablesNowTitle, tablesProposedTitle, waitingSetKey, READY_HINT, READY_LABEL } from './mastermind-host-helpers';
import type { RecordingState } from '@/app/data/event-mastermind-service';

const START_LOCK_MS = 10_000;
/** A save that has not answered by now is given up on (founder, 2026-10-05: "it just hangs on
 * Grouping…" while the venue network dropped). The page then asks whether it landed anyway. */
const SAVE_DEADLINE_MS = 15_000;
/** The write itself; the "did it land?" check gets what is left of SAVE_DEADLINE_MS (Codex review:
 * the whole interaction, not one request, is what must end within 15 s). */
const WRITE_DEADLINE_MS = 10_000;
/** The fresh board after a save; it never holds the button. */
const CHECK_DEADLINE_MS = 6_000;

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('deadline')), ms);
    work.then(
      value => { clearTimeout(timer); resolve(value); },
      err => { clearTimeout(timer); reject(err); },
    );
  });
}
const PREP_POLL_MS = 60_000;
const TRANSCRIBING_POLL_MS = 15_000;
const MIC_LETTER = { usbc: 'C', lightning: 'L', other: '?' } as const;

/** The name of the part running now, beside the host's clock. */
const PART_NAME: Record<Exclude<RoundPhase, 'over'>, string> = copyOf(() => ({
  seating: t`Finding tables`,
  // Only a round saved before the reading part was dropped can still be in it.
  reading: t`Reading`,
  first: t`Speaker 1`,
  second: t`Speaker 2`,
  observer: t`Observer`,
}));

/** The fixed column names on the host grid; the badge beside each shows who speaks right now. */
const COLUMN_LABEL = copyOf(() => ({ first: t`Speaker 1`, second: t`Speaker 2`, observer: t`Observer` } as const));

interface Settings {
  groupSize: 2 | 3 | 4;
  toggles: GroupingToggles;
  /** Minutes for the next round, stored with it when it starts (never moves a running round). */
  minutes: RoundMinutes;
  /** "Swap at half time" — off: one talking part, the pair trade the badges themselves. */
  splitSpeakers: boolean;
  /** The Sales Mastermind's minutes for the next round; its own, so switching flow never overwrites Clarity Night's. */
  mastermindMinutes: RoundMinutes;
  /** Which defaults those minutes were saved under; older ones are ignored on load. */
  mastermindMinutesV?: number;
  /** "Match on #tag": the tag the next round is grouped on (empty = the event's statement tag). */
  matchTag: string;
}

const DEFAULT_SETTINGS: Settings = {
  groupSize: 3,
  toggles: DEFAULT_TOGGLES,
  minutes: DEFAULT_ROUND_MINUTES,
  splitSpeakers: true,
  mastermindMinutes: MASTERMIND_MINUTES,
  mastermindMinutesV: MASTERMIND_MINUTES_VERSION,
  matchTag: '',
};

/** The three time settings, in seconds: what they are called, the range the database accepts, and
 * the step (P1430: finding a table steps in 30 s — a Demo table is found in 30 s). */
const MINUTE_FIELDS: { key: keyof RoundMinutes; label: string; min: number; max: number; step: number }[] = copyOf(() => ([
  { key: 'seatingS', label: t`Tables`, min: 0, max: 30 * 60, step: 30 },
  { key: 'speakerS', label: t`Speaker`, min: 60, max: 60 * 60, step: 60 },
  { key: 'observerS', label: t`Observer`, min: 0, max: 60 * 60, step: 60 },
]));

/** P1430 presets (founder walkthrough 9): one demo table runs short, every table runs standard.
 * Switching "Who plays" sets the minutes; switching back restores the standard ones. */
const DEMO_MINUTES: RoundMinutes = { seatingS: 30, speakerS: 180, observerS: 60 };
const STANDARD_MINUTES: RoundMinutes = DEFAULT_ROUND_MINUTES;
/** A Demo seats only the chosen: pair them on disagreement, nothing else to balance. */
const DEMO_TOGGLES: GroupingToggles = { gap: true, recorders: false, unmet: false };

/** "30 s", "6 min", "1½ min". */
function formatSeconds(s: number): string {
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 === 0 ? `${m} min` : t`${m}½ min`;
}

/** Per-host convenience: survives a reload of the panel, never needed for the evening to run. */
function useSettings(eventId: string | undefined): [Settings, (s: Settings) => void] {
  const storageKey = eventId ? `p1337-host-settings:${eventId}` : null;
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  useEffect(() => {
    if (!storageKey) return;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const saved = dropStaleMastermindMinutes(JSON.parse(raw) as Partial<Settings>);
        setSettings({ ...DEFAULT_SETTINGS, ...saved, minutes: { ...DEFAULT_ROUND_MINUTES, ...saved.minutes } });
      }
    } catch {
      /* defaults */
    }
  }, [storageKey]);
  const update = useCallback(
    (next: Settings) => {
      setSettings(next);
      try {
        if (storageKey) localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        /* storage unavailable — the setting still applies for this visit */
      }
    },
    [storageKey],
  );
  return [settings, update];
}

/* ── The projector ───────────────────────────────────────────────────────── */

function ScreenView({
  round,
  rounds,
  seats,
  byId,
  room,
  ended,
}: {
  round: EventRound | null;
  /** Every round so far — a round's name ("Demo", "Round 2") depends on the ones before it. */
  rounds: EventRound[];
  seats: Seat[];
  byId: Map<string, EventRoomMember>;
  room: EventRoomMember[];
  ended: boolean;
}) {
  useLanguage();
  const clock = useClock(round, seats);
  const bell = useBell();
  useRoundBell(round, clock?.phase, bell);
  const { w, h } = useViewport();
  const hasObserver = seats.some(s => s.role === 'observer');
  const tables = groupByTable(seats);
  const maxSeats = Math.max(2, ...tables.map(t => tableSeats(t).length));
  const wide = w >= 768;
  const layout = wide ? screenLayout(tables.length, maxSeats, w, h) : { cols: 1, rows: tables.length, fontPx: 20 };
  const crowded = layout.fontPx < 26;
  const gridStyle: CSSProperties = wide
    ? {
        gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
        // One or two tables: rows sized to the cards, centred — never stretched tall.
        gridTemplateRows: tables.length <= 2 ? `repeat(${layout.rows}, auto)` : `repeat(${layout.rows}, minmax(0, 1fr))`,
        alignContent: tables.length <= 2 ? 'center' : undefined,
        // A lone table or two: cards side by side at a card's width, centred — not stretched across.
        maxWidth: layout.cols * SCREEN_CARD_MAX_EM * layout.fontPx + SCREEN_GAP * (layout.cols - 1),
        width: '100%',
        marginInline: 'auto',
      }
    : {};

  return (
    // Fixed over the page so the projector carries no site chrome (header, menus).
    <div
      className={cn('fixed inset-0 z-[100] bg-white print:static', wide ? 'flex flex-col overflow-hidden' : 'overflow-auto')}
      style={{ padding: SCREEN_PAD }}
      data-testid="host-screen"
    >
      <button
        type="button"
        onClick={bell.toggle}
        className="absolute right-2 top-2 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm text-muted-foreground hover:bg-muted print:hidden"
        aria-pressed={bell.on}
        aria-label={bell.on ? t`Sound on — tap to mute` : t`Sound off — tap for the bell`}
        data-testid="screen-bell"
      >
        {bell.on ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
      </button>
      {round && clock ? (
        <>
          <div
            className={cn('flex gap-x-10 gap-y-4', wide ? 'items-center' : 'flex-col')}
            style={wide ? { height: SCREEN_HEADER - SCREEN_GAP } : undefined}
          >
            <h1 className="shrink-0 text-3xl sm:text-4xl font-semibold text-muted-foreground">{roundLabel(rounds, round)}</h1>
            <div className="min-w-0 flex-1 print:hidden">
              <PhaseStrip clock={clock} timing={roundTiming(round)} hasObserver={hasObserver} large />
            </div>
            <div className="shrink-0 print:hidden">
              <ClockNumber clock={clock} large />
            </div>
          </div>
          <div className={cn('grid', wide ? 'min-h-0 flex-1' : 'mt-6')} style={{ ...gridStyle, gap: SCREEN_GAP, marginTop: wide ? SCREEN_GAP : undefined }}>
            {tables.map(table => (
              <div
                key={table.no}
                className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-border break-inside-avoid"
                style={{ fontSize: layout.fontPx, padding: '0.7em 0.8em' }}
                data-testid="screen-table"
              >
                <p className="text-[1.1em] font-semibold leading-tight"><Trans>Table {table.no}</Trans></p>
                <ul className="mt-[0.5em] space-y-[0.45em]">
                  {tableSeats(table).map(s => {
                    const m = byId.get(s.id);
                    return (
                      <li key={s.id} className="flex items-center gap-[0.5em]">
                        {round.splitSpeakers || s.role === 'observer' ? (
                          <RoleBadge role={liveRole(s.role, clock.phase)} style={{ width: '1.6em', height: '1.6em', fontSize: '1em' }} />
                        ) : (
                          <PairBadge style={{ width: '1.6em', height: '1.6em', fontSize: '1em' }} />
                        )}
                        {/* The avatar's own wrapper is inline-block and unsized: stretch it so the face scales with the type. */}
                        <span
                          className="shrink-0 [&>div]:!block [&>div]:!h-full [&>div]:!w-full"
                          style={{ width: '2.67em', height: '2.67em', fontSize: '0.6em' }}
                        >
                          <Avatar member={m} className="!h-full !w-full !text-[1em] !ring-offset-1" />
                        </span>
                        <span className="min-w-0 font-medium leading-tight">{crowded ? shortName(m?.displayName ?? '—') : m?.displayName ?? '—'}</span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="grid min-h-[80vh] place-items-center text-center">
          <div>
            <h1 className="text-5xl sm:text-7xl font-semibold">{ended ? t`Evening ended` : t`${nextRoundLabel(rounds, false)} starts soon`}</h1>
            {!ended && room.length > 0 && (
              <ul className="mx-auto mt-10 flex max-w-5xl flex-wrap justify-center gap-4" aria-label={t`In the room`}>
                {room.map(m => (
                  <li key={m.id} className="flex w-24 flex-col items-center gap-2">
                    <Avatar member={m} className="!h-16 !w-16 !text-xl" />
                    <span className="w-full truncate text-lg">{firstName(m.displayName)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── People: the round's tables, then who is waiting, then who is out ────── */

interface PersonMarks {
  prep?: PrepMarkState;
  transcribing: boolean;
  /** The mastermind's three recording states; replaces the red dot in that flow. */
  recording?: RecordingState;
  /** D17: a canvas is shared and the person has not owned a table yet. The seated people have no row in the mastermind's list, so the tile carries it. */
  ready?: boolean;
  /** H1: opted out of the Clarity Meeting Principle (the mastermind's host screen only; never the projector). */
  optedOut?: boolean;
}

/** Host-only, never on the screen: prepared · recording volunteer (+ the mic they need) · live transcription. */
function StatusMarks({ marks, lifted }: { marks?: PersonMarks; lifted: boolean }) {
  useLanguage();
  const prep = marks?.prep;
  const tone = lifted ? 'text-white' : '';
  return (
    <span className="mt-0.5 flex flex-col items-center gap-0.5">
    <span className="flex h-3.5 items-center justify-center gap-1">
      {prep?.prepared && (
        <Check className={cn('h-3.5 w-3.5', tone || 'text-green-600')} aria-label={PREPARED_COPY.hint}>
          <title>{PREPARED_COPY.hint}</title>
        </Check>
      )}
      {prep?.mic && (
        <span className={cn('inline-flex items-center', tone || 'text-muted-foreground')} title={MIC_HINTS[prep.mic]} aria-label={MIC_HINTS[prep.mic]}>
          <Mic className="h-3.5 w-3.5" />
          {prep.mic !== 'own' && <span className="text-[10px] font-semibold leading-none">{MIC_LETTER[prep.mic]}</span>}
        </span>
      )}
      {marks?.ready && (
        <span className={cn('rounded-full px-1.5 text-[10px] font-semibold leading-4', lifted ? 'bg-white/20 text-white' : 'bg-blue-50 text-blue-700')} title={READY_HINT} data-testid="mm-ready">{READY_LABEL}</span>
      )}
      {marks?.recording && <RecordingMark state={marks.recording} lifted={lifted} />}
      {marks?.transcribing && (
        <span className={cn('h-2 w-2 rounded-full bg-red-500', lifted && 'ring-2 ring-white')} title={t`Transcribing now`} aria-label={t`Transcribing now`} data-testid="mark-transcribing" />
      )}
    </span>
    {/* On its own line under the name and marks, so neither clips in the narrow cell (320 px). */}
    {marks?.optedOut && (
      <span className={cn('whitespace-nowrap rounded-full px-1.5 text-[9px] font-semibold leading-3.5', lifted ? 'bg-white/20 text-white' : 'bg-muted text-muted-foreground')} title={t`Opted out of the Clarity Meeting Principle`} data-testid="mm-opted-out">{OPTED_OUT_MARK}</span>
    )}
    </span>
  );
}

/**
 * One person. Tapped, the tile itself carries what can be done with them — Out (or Back in) and
 * Cancel — and every tile they could trade seats with says "Swap" (founder walkthrough 4: "Out
 * should appear on the card itself"). No bar at the bottom of the page to look for.
 */
function PersonTile({
  member,
  marks,
  lifted,
  out,
  tappedIn,
  swapHint,
  actions,
  onTap,
  testId,
}: {
  member: EventRoomMember | undefined;
  marks?: PersonMarks;
  lifted: boolean;
  out?: boolean;
  tappedIn?: boolean;
  /** Tapping this tile now trades seats with the lifted one. */
  swapHint?: boolean;
  /** Shown on the lifted tile: Out / Back in, and Cancel. */
  actions?: ReactNode;
  onTap?: () => void;
  testId: string;
}) {
  useLanguage();
  const face = (
    <>
      <span className="relative">
        <Avatar member={member} className="!h-8 !w-8 !text-xs lg:!h-12 lg:!w-12 lg:!text-sm" />
        {tappedIn && (
          <MapPin
            className="absolute -bottom-1 -right-1.5 h-4 w-4 rounded-full bg-blue-600 p-0.5 text-white"
            aria-label={t`at their table`}
          />
        )}
      </span>
      <span className="mt-1 block w-full truncate text-xs min-[375px]:text-[13px] lg:text-sm font-medium">{firstName(member?.displayName ?? '—')}</span>
    </>
  );
  const sub = out ? (
    <span className={cn('block text-[11px] lg:text-xs', lifted ? 'text-white/80' : 'text-muted-foreground')}><Trans>Out</Trans></span>
  ) : swapHint ? (
    <span className="mt-0.5 block h-3.5 text-[11px] font-semibold leading-none text-blue-600 lg:text-xs"><Trans>Swap</Trans></span>
  ) : (
    <StatusMarks marks={marks} lifted={lifted} />
  );
  const cls = cn(
    'flex w-full min-w-0 flex-col items-center rounded-lg px-0.5 py-1.5 text-center leading-tight',
    lifted
      ? 'bg-blue-600 text-white'
      : swapHint
        ? 'border border-dashed border-blue-400 bg-blue-50 text-foreground'
        : onTap
          ? 'border border-border bg-white text-foreground'
          : 'bg-muted/60 text-foreground',
    out && !lifted && 'opacity-60',
  );
  if (!onTap) {
    return (
      <div className={cls} data-testid={testId}>
        {face}
        {sub}
      </div>
    );
  }
  const focus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500';
  if (lifted && actions) {
    // A tile holding buttons cannot itself be a button: the face cancels, the row acts.
    return (
      <div className={cn(cls, 'relative min-h-[76px] lg:min-h-[104px] lg:py-2.5')} data-testid={testId} data-out={out ? 'true' : undefined}>
        <button type="button" onClick={onTap} aria-pressed className={cn('flex w-full flex-col items-center rounded-md', focus)}>
          {face}
        </button>
        {actions}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={onTap}
      data-testid={testId}
      data-out={out ? 'true' : undefined}
      aria-pressed={lifted}
      className={cn(cls, 'min-h-[76px] lg:min-h-[104px] lg:py-2.5', focus)}
    >
      {face}
      {sub}
    </button>
  );
}

/** The tables of one round. Tappable for the current round; the same picture, fixed, for past ones. */
function TablesGrid({
  seats,
  byId,
  phase,
  split = true,
  marksFor,
  lifted,
  isOut,
  canSwap,
  actions,
  onTap,
  labels,
  silentTableNos,
  title,
}: {
  seats: Seat[];
  byId: Map<string, EventRoomMember>;
  phase: RoundPhase;
  /** false: no swap at half time — no column turns bold, the pair trade places themselves. */
  split?: boolean;
  marksFor?: (memberId: string) => PersonMarks;
  lifted?: string | null;
  isOut?: (id: string) => boolean;
  canSwap?: (id: string) => boolean;
  actions?: ReactNode;
  onTap?: (id: string) => void;
  /** The mastermind's column names (Clarity Canvas owner, Peer, Observer); no S / L card, no swap. */
  labels?: Record<SeatRole, string>;
  /** Tables with nobody's words: their number stands out. */
  silentTableNos?: number[];
  /** A line above the grid saying which tables these are (the mastermind labels the current and the proposed ones). */
  title?: string;
}) {
  useLanguage();
  const tables = groupByTable(seats);
  const hasObserver = tables.some(t => t.observers.length > 0);
  const cols = hasObserver
    ? 'grid-cols-[1.5rem_repeat(3,minmax(0,1fr))] min-[375px]:grid-cols-[1.75rem_repeat(3,minmax(0,1fr))] lg:grid-cols-[2.5rem_repeat(3,minmax(0,1fr))]'
    : 'grid-cols-[1.5rem_repeat(2,minmax(0,1fr))] min-[375px]:grid-cols-[1.75rem_repeat(2,minmax(0,1fr))] lg:grid-cols-[2.5rem_repeat(2,minmax(0,1fr))]';
  const columns: SeatRole[] = hasObserver ? ['first', 'second', 'observer'] : ['first', 'second'];
  const tile = (s: Seat) => {
    const out = isOut?.(s.id) ?? false;
    return (
      <PersonTile
        key={s.id}
        member={byId.get(s.id)}
        marks={marksFor?.(s.id)}
        lifted={lifted === s.id}
        out={out}
        // The mastermind has no "we're seated" tap (labels are set only there), so nothing is ever "at their table".
        tappedIn={!labels && !!(s as RoundSeat).confirmedAt}
        swapHint={canSwap?.(s.id)}
        actions={actions}
        onTap={onTap ? () => onTap(s.id) : undefined}
        testId="round-grid-name"
      />
    );
  };
  return (
    <div className={cn('grid gap-1 min-[375px]:gap-1.5 lg:gap-2', cols)} data-testid="round-grid">
      {title && <p className="col-span-full text-xs font-medium uppercase tracking-wide text-muted-foreground" data-testid="round-grid-title">{title}</p>}
      <span aria-hidden="true" />
      {columns.map(col => {
        const role = liveRole(col, phase);
        const speaking = split && role === 'speaker' && phase !== 'seating' && phase !== 'over';
        // No swap at half time: no starter is assigned — both speaker columns are "the pair".
        const pair = !split && col !== 'observer' && !labels;
        return (
          <p
            key={col}
            className={cn('flex min-w-0 items-center justify-center gap-1.5 text-xs', speaking ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground')}
            data-testid="round-grid-role"
          >
            {labels ? null : pair ? <PairBadge className="h-5 w-5 text-[11px]" /> : <RoleBadge role={role} className="h-5 w-5 text-[11px]" />}
            {/* One line always: in the narrower preview card "Speaker 2" wrapped at 375px. */}
            <span className={labels ? 'min-w-0 break-words text-center leading-tight' : 'hidden min-w-0 truncate min-[375px]:inline'}>{pair ? t`Pair` : (labels ?? COLUMN_LABEL)[col]}</span>
          </p>
        );
      })}
      {tables.map(table => (
        <div key={table.no} className="contents">
          <div
            className={cn('grid place-items-center rounded-lg bg-muted text-sm lg:text-base font-semibold text-muted-foreground', silentTableNos?.includes(table.no) && 'bg-red-100 text-red-700 ring-2 ring-red-500')}
            data-silent={silentTableNos?.includes(table.no) ? 'true' : undefined}
            aria-label={t`Table ${table.no}`}
          >
            {table.no}
          </div>
          <div className="flex">{table.first ? tile(table.first) : null}</div>
          <div className="flex">{table.second ? tile(table.second) : null}</div>
          {/* Two observers stack: side by side at 320px each tile was ~36px wide (visual QA). */}
          {hasObserver && <div className="flex flex-col gap-1">{table.observers.map(tile)}</div>}
        </div>
      ))}
    </div>
  );
}

function PeopleGroup({
  title,
  people,
  lifted,
  marksFor,
  out,
  hideCount,
  action,
  actions,
  onTap,
}: {
  title: string;
  people: EventRoomMember[];
  lifted: string | null;
  marksFor: (memberId: string) => PersonMarks;
  out?: boolean;
  hideCount?: boolean;
  action?: ReactNode;
  /** Out / Back in and Cancel, shown on the lifted tile. */
  actions?: ReactNode;
  onTap: (id: string) => void;
}) {
  if (people.length === 0) return null;
  return (
    <div data-testid={out ? 'host-out' : 'host-waiting'}>
      <div className="mb-1.5 flex min-h-10 items-center justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {title} {!hideCount && <span className="tabular-nums">{people.length}</span>}
        </p>
        {action}
      </div>
      <div className="grid grid-cols-3 gap-1 min-[375px]:grid-cols-4 min-[375px]:gap-1.5 lg:grid-cols-6 lg:gap-2">
        {people.map(m => (
          <PersonTile
            key={m.id}
            member={m}
            marks={marksFor(m.id)}
            lifted={lifted === m.id}
            actions={actions}
            onTap={() => onTap(m.id)}
            testId="host-member"
          />
        ))}
      </div>
    </div>
  );
}

/* ── Preview: the proposed tables, before the round starts (P1430) ────────── */

/** The round the host is about to start, as proposed — nothing is saved until Start. */
interface Preview {
  /** Storage order of the round it becomes (round_no). */
  roundNo: number;
  demo: boolean;
  seats: Seat[];
  /** Who the arrangement was built from, to notice who left or arrived since. */
  ids: string[];
  /** 0 = the deterministic grouping; each Shuffle adds one. */
  shuffle: number;
  /** "Ana left · Ben arrived": said once the arrangement was rebuilt for them. */
  changed: string | null;
}

function RoundPreview({
  label,
  preview,
  byId,
  marksFor,
  busy,
  onSwap,
  onShuffle,
  onStart,
  onBack,
  labels,
  notes,
  gridTitle,
}: {
  label: string;
  preview: Preview;
  byId: Map<string, EventRoomMember>;
  marksFor: (memberId: string) => PersonMarks;
  busy: null | 'grouping' | 'saving';
  onSwap: (a: string, b: string) => void;
  onShuffle: () => void;
  onStart: () => void;
  onBack: () => void;
  /** The mastermind: its column names, and what the proposed tables break. */
  labels?: Record<SeatRole, string>;
  notes?: ReactNode;
  gridTitle?: string;
}) {
  useLanguage();
  const [lifted, setLifted] = useState<string | null>(null);
  useEffect(() => setLifted(null), [preview.seats]);
  const onTap = (id: string) => {
    // Start has captured the arrangement: a swap now would show tables that are not the ones saved.
    if (busy) return;
    if (!lifted) return setLifted(id);
    if (lifted === id) return setLifted(null);
    onSwap(lifted, id);
    setLifted(null);
  };
  return (
    <div className="mt-3" data-testid="host-preview" data-demo={preview.demo ? 'true' : undefined}>
      <p className="text-base font-semibold" data-testid="host-preview-title">
        <Trans>{label}: these tables?</Trans>
      </p>
      <p className="text-sm text-muted-foreground"><Trans>Tap two names to swap them.</Trans></p>
      {preview.changed && (
        <p role="status" className="mt-2 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900" data-testid="host-preview-changed">
          <Trans>{preview.changed}. Tables updated.</Trans>
        </p>
      )}
      <div className="mt-3">
        <TablesGrid
          seats={preview.seats}
          byId={byId}
          phase="seating"
          marksFor={marksFor}
          lifted={lifted}
          canSwap={id => !busy && !!lifted && lifted !== id}
          onTap={onTap}
          labels={labels}
          title={gridTitle}
        />
      </div>
      {notes}
      <Button
        type="button"
        className="mt-4 w-full min-h-12 text-base bg-blue-500 hover:bg-blue-600 text-white"
        onClick={onStart}
        disabled={!!busy}
        data-testid="host-preview-start"
      >
        {busy === 'saving' ? t`Starting…` : t`Start now`}
      </Button>
      <div className="mt-2 flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" className="min-h-11" onClick={onBack} disabled={!!busy} data-testid="host-preview-back">
          <Trans>Back</Trans>
        </Button>
        <Button type="button" variant="outline" className="min-h-11 gap-1.5" onClick={onShuffle} disabled={!!busy} data-testid="host-preview-shuffle">
          <Shuffle className="h-4 w-4" /> <Trans>Shuffle</Trans>
        </Button>
      </div>
    </div>
  );
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Two named choices side by side (a pressed-button pair, as "Swap at half time / One talk" was). */
function Segmented<V extends string>({
  label,
  testId,
  value,
  options,
  onChange,
}: {
  label: string;
  testId: string;
  value: V;
  options: readonly (readonly [V, string, string])[];
  onChange: (value: V) => void;
}) {
  return (
    <div className="inline-flex w-full rounded-lg bg-muted p-1" role="group" aria-label={label} data-testid={testId} data-value={value}>
      {options.map(([v, text, id]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          data-testid={id}
          className={cn('min-h-10 flex-1 rounded-md px-2 text-sm', value === v ? 'bg-white font-semibold shadow-sm' : 'text-muted-foreground')}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** "Ana left · Ben arrived" between two sets of people, or null when nobody changed. */
function whoChanged(before: string[], after: string[], names: Map<string, string>): string | null {
  const was = new Set(before);
  const now = new Set(after);
  const left = before.filter(id => !now.has(id)).map(id => firstName(names.get(id) ?? t`Someone`));
  const came = after.filter(id => !was.has(id)).map(id => firstName(names.get(id) ?? t`Someone`));
  const parts = [
    left.length ? t`${left.join(', ')} left` : '',
    came.length ? t`${came.join(', ')} arrived` : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/* ── Page ─────────────────────────────────────────────────────────────────── */


/**
 * "Match on" (founder walkthrough 7): a choice among the sets that already exist — the event's own
 * first (the default), then every event's topic and the fixed topic tags (P1401's list, so a new
 * Clarity Night topic appears without anyone editing code), then the named sets. No typing.
 */
function useMatchTagOptions(eventTag: string | null | undefined): string[] {
  const [topicTags, setTopicTags] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    void getEventTopicTags().then(tags => {
      if (!cancelled) setTopicTags(tags);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  // i18n-ignore: tags are stored values, no words are made here
  return useMemo(
    () => [...new Set([eventTag, ...topicTags, ...FIXED_TOPIC_TAGS, ...knownSetTags()].filter((t): t is string => !!t))],
    [eventTag, topicTags],
  );
}

export function EventHostPage() {
  useLanguage();
  const { slug, event, loading } = useEventRoomAccess();
  const { user, session, sessionChecked } = useAuth();
  const { flow, choose: chooseFlow } = useHostFlow(event);
  const [params] = useSearchParams();
  // /presi4 slide 17: `view=compare` projects one table's comparison; it skips the host polling
  // like the screen view does.
  const isCompare = params.get('view') === 'compare';
  const isScreen = params.get('view') === 'screen' || isCompare;
  // The signed-in id comes from the session, not the profile (as in EventRoomAccess): arriving
  // through a sign-in link, the profile loads after the event, and checking `user` alone showed
  // the host "Only the host can run this event" until a reload.
  const viewerId = session?.user?.id ?? user?.id ?? null;
  const isHost = !!viewerId && !!event && event.hostId === viewerId;
  const eventId = isHost ? event?.id : undefined;

  const [roster, setRoster] = useState<EventRoomMember[]>([]);
  const [presence, setPresence] = useState<Map<string, RoundPresence>>(new Map());
  const [prepRows, setPrepRows] = useState<HostPrepRow[]>([]);
  const [transcribing, setTranscribing] = useState<Set<string>>(new Set());
  const { state, loaded, refresh } = useEventRounds(eventId);
  const [settings, setSettings] = useSettings(eventId);
  const matchOptions = useMatchTagOptions(event?.statementTag);
  // Walkthrough 8: "End the evening" asks once, inline (no browser dialog), before every phone moves to Close.
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmNext, setConfirmNext] = useState(false);
  // P1699: "Reset rounds" asks once, inline, like "End the evening".
  const [confirmReset, setConfirmReset] = useState(false);
  // An open confirm whose rounds were reset elsewhere (another host device) closes, so it never reappears unasked
  // under the next round 1 (/finish round 2).
  // Keyed on the first round's id, so a reset followed by a new round 1 within one poll still closes it.
  const firstRoundId = state.rounds[0]?.id ?? null;
  useEffect(() => { setConfirmReset(false); }, [firstRoundId]);
  // Skipping the canvas update asks once: it leaves the owners no time to update.
  const [lifted, setLifted] = useState<string | null>(null);
  const [undoStack, setUndoStack] = useState<{ roundId: string; seats: Seat[]; label: string }[]>([]);
  const [busy, setBusy] = useState<null | 'grouping' | 'saving'>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => (eventId ? subscribeToRoomRoster(eventId, setRoster) : undefined), [eventId]);

  const refreshPresence = useCallback(async () => {
    if (!eventId) return;
    try {
      setPresence(await getRoundPresence(eventId));
    } catch {
      /* keep */
    }
  }, [eventId]);

  useEffect(() => {
    if (!eventId || isScreen) return;
    void refreshPresence();
    const id = setInterval(() => void refreshPresence(), ROUNDS_POLL_MS);
    return () => clearInterval(id);
  }, [eventId, isScreen, refreshPresence]);

  // The preparation (P1336/P1386): who prepared, who volunteers to record and with which mic —
  // and, for the grouping, who is a confirmed recorder. Re-read as the room grows and once a
  // minute, since people finish preparing in the room.
  useEffect(() => {
    if (!eventId || isScreen) return;
    let cancelled = false;
    const read = () =>
      getPrepHostView(eventId)
        .then(rows => { if (!cancelled) setPrepRows(rows); })
        .catch(() => { /* keep what is shown; group without the recorder signal */ });
    void read();
    const id = setInterval(read, PREP_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [eventId, isScreen, roster.length]);

  // Live transcription: who is being transcribed right now (host-only read, profile ids only).
  useEffect(() => {
    if (!eventId || isScreen) return;
    let cancelled = false;
    const read = () =>
      getTranscribingNow(eventId)
        .then(set => { if (!cancelled) setTranscribing(set); })
        .catch(() => { /* keep what is shown */ });
    void read();
    const id = setInterval(read, TRANSCRIBING_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [eventId, isScreen]);

  // The host is not seated: they run the room (an odd person observes or makes a table of two).
  const members = useMemo(() => roster.filter(m => m.profileId !== event?.hostId), [roster, event?.hostId]);
  const names = useMemo(() => new Map(roster.map(m => [m.id, m.displayName])), [roster]);
  const byId = useMemo(() => new Map(roster.map(m => [m.id, m])), [roster]);
  const profileIds = useMemo(() => members.map(m => m.profileId).filter((p): p is string => !!p), [members]);
  const mm = useMastermindHost({ eventId, active: flow === MASTERMIND_FLOW, screen: isScreen, rounds: state.rounds, seatsByRound: state.seatsByRound, members, refreshRounds: refresh });
  // The mastermind says "Discussion round N" everywhere a round is named; every other flow keeps "Round N".
  const rn = roundNames(mm.active);
  // The waiting list re-reads only when its set changes, not on every host-state poll (spec Cost Budget).
  const waitingKey = useMemo(() => waitingSetKey(mm.people), [mm.people]);
  // Showcase (founder walkthrough 6, option 7C), called the Demo since P1430: the host chooses who
  // sits; everyone else watches. null = every table plays.
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  // The mastermind has no Demo table: a choice made on another flow before a switch does not carry over.
  useEffect(() => { if (mm.active) setChosen(null); }, [mm.active]);
  // "Match on #tag" (founder walkthrough 6): the next round is grouped on this tag; empty = the
  // event's. A Demo always uses the event's own set (P1430: "Match on" is hidden for it).
  const matchTag = (chosen ? '' : settings.matchTag.trim()) || event?.statementTag || null;
  const positions = useTagPositions(isScreen || mm.active ? null : matchTag, profileIds);
  const [preview, setPreview] = useState<Preview | null>(null);
  // A start of our own is in flight: the poll that sees the new round must not read it as "another
  // device started it".
  const startingRef = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pairHint, setPairHint] = useState<string | null>(null);
  // A Demo's minutes live only while "One demo table" is on — never in the saved settings, so a
  // reload cannot leave "All tables" running at Demo timings (Opus review).
  const [demoMinutes, setDemoMinutes] = useState<RoundMinutes>(DEMO_MINUTES);
  // The round this device just started, until the board shows it: Start stays locked meanwhile,
  // and its arrival is never read as "started on another device" (Opus review).
  const [pendingNo, setPendingNo] = useState<number | null>(null);
  const pendingRef = useRef<number | null>(null);
  const recorderProfiles = useMemo(() => new Set(prepRows.filter(r => r.researchState === 'confirmed').map(r => r.profileId)), [prepRows]);
  const prepMarks = useMemo(() => prepMarksByProfile(prepRows), [prepRows]);
  const optIns = useMemo(() => optInsByProfile(prepRows), [prepRows]);
  // Fresh without a new read: the room's own answer arrives on the roster subscription the page already holds (realtime, every state visible) and wins over the
  // preparation rows, which are only re-read once a minute; a person with no answer in the room falls back to those rows.
  const isOptedOut = useCallback((memberId: string) => {
    const member = byId.get(memberId);
    if (member?.optedIn != null) return member.optedIn === false;
    return optIns.get(member?.profileId ?? '')?.state === 'out';
  }, [optIns, byId]);
  // Marks by place (UAT 2026-11-13 (d), H2). The mastermind: a round PREVIEW shows the mic connector, the recording state and the opt-out mark; a RUNNING round the
  // recording state and the opt-out mark (no connector); PAST rounds only the connector. Other flows keep one set of marks everywhere.
  const marksAt = useCallback(
    (memberId: string, place: 'preview' | 'running' | 'past'): PersonMarks => {
      const profileId = byId.get(memberId)?.profileId;
      if (profileId && mm.active) {
        const connector = mm.personOf(memberId)?.phone ?? null;
        if (place === 'past') return { prep: { prepared: false, mic: connector }, transcribing: false };
        // Exactly the listed marks (H2): no prepared tick and no "ready" pill; the connector only in a preview.
        return { prep: { prepared: false, mic: place === 'preview' ? connector : null }, transcribing: false, recording: mm.recordingOf(memberId), optedOut: isOptedOut(memberId) };
      }
      return profileId ? { prep: prepMarks.get(profileId), transcribing: transcribing.has(profileId) } : { transcribing: false };
    },
    [byId, prepMarks, transcribing, mm, isOptedOut],
  );
  const previewMarksFor = useCallback((memberId: string) => marksAt(memberId, 'preview'), [marksAt]);
  const pastMarksFor = useCallback((memberId: string) => marksAt(memberId, 'past'), [marksAt]);

  const round = currentRound(state);
  // The tables of a running round, and the people outside them: a running round's marks. With no round on, the people list is a proposal's place (connector shown).
  const marksFor = useCallback((memberId: string) => marksAt(memberId, round ? 'running' : 'preview'), [marksAt, round]);
  const tableMarksFor = useCallback((memberId: string) => marksAt(memberId, 'running'), [marksAt]);
  const seats: RoundSeat[] = round ? state.seatsByRound.get(round.id) ?? [] : [];
  const lastRound = state.rounds[state.rounds.length - 1];
  const evening = state.rounds.length === 0 ? 'before' : lastRound?.endedAt ? 'ended' : 'running';
  const nextNo = state.rounds.length + 1;
  // A double tap on "Start round 1" must not also start round 2: the button that just
  // changed label stays locked for the first seconds of a round.
  const now = useNow(!!round);
  const justStarted = !!round && now - new Date(round.startedAt).getTime() < START_LOCK_MS;
  // Codex review: a confirm opened for one round never carries into the next (another device
  // may have started it), so one tap cannot skip a round.
  useEffect(() => { setConfirmNext(false); }, [round?.id]);

  // Undo applies to one round only.
  useEffect(() => {
    setUndoStack([]);
    setLifted(null);
  }, [round?.id]);

  const gap = useCallback(
    (a: string, b: string) => {
      const pa = roster.find(m => m.id === a)?.profileId;
      const pb = roster.find(m => m.id === b)?.profileId;
      if (!pa || !pb) return null;
      return pairGap(numericPositions(positions.byProfile.get(pa)), numericPositions(positions.byProfile.get(pb)));
    },
    [roster, positions],
  );

  // The minutes the next round starts with: the Demo's while "One demo table" is on, else the saved ones.
  const minutes = chosen ? demoMinutes : mm.active ? settings.mastermindMinutes : settings.minutes;
  // The mastermind never swaps at half time: its talk is one part.
  const swapAtHalf = settings.splitSpeakers && !mm.active;
  const setMinutes = (next: RoundMinutes) =>
    chosen ? setDemoMinutes(next) : setSettings(mm.active ? { ...settings, mastermindMinutes: next } : { ...settings, minutes: next });

  // P1430: `sits_out_round` names a COUNTED round (what the host and the room read), so marking
  // someone out of "Round 1" never takes them out of the Demo before it. A Demo (displayNo null)
  // seats only the chosen, so the mark does not apply to it.
  const poolFor = useCallback(
    (displayNo: number | null, from: Map<string, RoundPresence> = presence) =>
      members
        .filter(m => {
          const p = from.get(m.id);
          return !p?.leftAt && (displayNo === null || p?.sitsOutRound !== displayNo);
        })
        .map(m => ({ id: m.id, recorder: !!m.profileId && recorderProfiles.has(m.profileId) })),
    [members, presence, recorderProfiles],
  );

  // Every round behind, the Demo included: people who sat together there have met.
  const historyBefore = useCallback(
    (roundNo: number) =>
      state.rounds.filter(r => r.roundNo < roundNo).map(r => state.seatsByRound.get(r.id) ?? []),
    [state],
  );

  const compute = useCallback(
    (roundNo: number, only: Set<string> | null, shuffle: number) => {
      const demosBefore = state.rounds.filter(r => r.showcase && r.roundNo < roundNo).length;
      const displayNo = only ? null : roundNo - demosBefore;
      if (mm.active && !only) return mm.plan(roundNo, poolFor(displayNo).map(p => p.id), shuffle).seats;
      const history = historyBefore(roundNo);
      return groupNextRound({
        people: poolFor(displayNo).filter(p => !only || only.has(p.id)),
        history,
        gap,
        // Plan three counted rounds ahead, or just this one past the third — there is no fixed
        // count. The Demos in the history are added back, so they do not eat into the plan; a Demo
        // plans only itself.
        totalRounds: displayNo === null ? history.length + 1 : Math.max(ROUNDS_PER_EVENING, displayNo) + demosBefore,
        groupSize: settings.groupSize,
        toggles: only ? DEMO_TOGGLES : settings.toggles,
        // Shuffle 0 keeps the seed: pressing Next round twice with nothing changed proposes the same tables.
        seed: shuffle ? `${eventId ?? ''}:shuffle:${shuffle}` : eventId ?? '',
      });
    },
    [state.rounds, poolFor, historyBefore, gap, settings, eventId, mm.active, mm.plan],
  );

  // Every save is bounded: no answer within SAVE_DEADLINE_MS and the request is dropped. A lost
  // answer is not a lost write, so `landed` (when given) asks the server whether it happened before
  // the host is told "That didn't save".
  const run = useCallback(
    async (write: (signal: AbortSignal) => Promise<unknown>, landed?: (signal: AbortSignal) => Promise<boolean>) => {
      setBusy('saving');
      setError(null);
      const save = new AbortController();
      const startedAt = Date.now();
      const timer = setTimeout(() => save.abort(), WRITE_DEADLINE_MS);
      let saved = false;
      try {
        // Let the busy label paint before the (synchronous, up to ~2s on a phone) search runs.
        await new Promise(resolve => setTimeout(resolve, 30));
        await withDeadline(write(save.signal), WRITE_DEADLINE_MS);
        saved = true;
      } catch (e) {
        if (landed) {
          const check = new AbortController();
          const left = Math.max(1_000, SAVE_DEADLINE_MS - (Date.now() - startedAt));
          saved = await withDeadline(landed(check.signal), left).catch(() => {
            check.abort();
            return false;
          });
        }
        if (!saved) setError(seatGuardRefusal(e) ?? extendRefusal(e) ?? t`That didn’t save. Try again.`);
      } finally {
        clearTimeout(timer);
        save.abort();
      }
      setBusy(null);
      // The board catches up on its next poll if this read is slow; it never holds the button.
      if (saved) void withDeadline(refresh(), CHECK_DEADLINE_MS).catch(() => undefined);
    },
    [refresh],
  );

  /** Who the round `roundNo` would seat: the room (less anyone out), or only the chosen for a Demo. */
  const poolIds = useCallback(
    (roundNo: number, only: Set<string> | null, from?: Map<string, RoundPresence>) => {
      const demosBefore = state.rounds.filter(r => r.showcase && r.roundNo < roundNo).length;
      return poolFor(only ? null : roundNo - demosBefore, from)
        .filter(p => !only || only.has(p.id))
        .map(p => p.id);
    },
    [state.rounds, poolFor],
  );

  // The preview follows the room (P1430): someone who left or arrived rebuilds it and is named; a
  // round started on another host device closes it and says so.
  useEffect(() => {
    if (!preview) return;
    if (state.rounds.length + 1 !== preview.roundNo) {
      const started = state.rounds[state.rounds.length - 1];
      if (!startingRef.current && started && started.roundNo !== pendingRef.current) {
        setNotice(t`${rn.name(state.rounds, started)} was started on another device.`);
      }
      setPreview(null);
      return;
    }
    const ids = poolIds(preview.roundNo, preview.demo ? chosen : null);
    const changed = whoChanged(preview.ids, ids, names);
    if (!changed || startingRef.current) return;
    if (ids.length < 2) {
      setPreview(null);
      setError(t`${changed}. Fewer than two people to seat.`);
      return;
    }
    setPreview({ ...preview, ids, seats: compute(preview.roundNo, preview.demo ? chosen : null, preview.shuffle), changed });
  }, [preview, state.rounds, poolIds, chosen, compute, names]);

  // The board has caught up with the round this device started: Start unlocks.
  useEffect(() => {
    if (pendingNo !== null && state.rounds.length >= pendingNo) {
      setPendingNo(null);
      pendingRef.current = null;
    }
  }, [pendingNo, state.rounds.length]);

  if (loading || !sessionChecked) return <ClarityPageLoader />;
  if (!event || !isHost) {
    return (
      <div className="mx-auto max-w-lg px-4 py-10 text-sm" data-testid="host-not-allowed">
        <p><Trans>Only the host can run this event.</Trans></p>
        <Link to={slug ? `/events/${slug}` : '/events'} className="mt-3 inline-block text-blue-600 underline">
          <Trans>Back to the event</Trans>
        </Link>
      </div>
    );
  }

  // The mastermind's evening ends only when the host ends it: a round that ended on its own is "between rounds" (no Evening ended, no Reopen).
  const ended = evening === 'ended' && (!mm.active || mm.eveningOver);

  if (isCompare) {
    const shown = round ?? lastRound ?? null;
    return (
      <TableCompareView
        round={shown}
        seats={shown ? state.seatsByRound.get(shown.id) ?? [] : []}
        byId={byId}
        tableNo={Number(params.get('table')) || 1}
        statementTag={event.statementTag}
        eventTitle={event.title}
      />
    );
  }
  if (isScreen) {
    if (mm.active) return <MastermindScreen round={round} rounds={state.rounds} seats={seats} byId={byId} recordingOf={round && !round.endedAt ? mm.recordingOf : undefined} room={members.filter(m => !presence.get(m.id)?.leftAt)} ended={ended} />;
    return <ScreenView round={round} rounds={state.rounds} seats={seats} byId={byId} room={members.filter(m => !presence.get(m.id)?.leftAt)} ended={ended} />;
  }

  // The grouping is synchronous and can take a second or two on a phone: let "Grouping…" paint first.
  const group = (build: () => void) => {
    setBusy('grouping');
    setTimeout(() => {
      try {
        build();
      } catch (e) {
        // A throw here used to leave no trace: the button came back and nothing opened. Say so, and keep the cause for Sentry.
        console.error('[host] building the seating preview failed', e);
        setError(t`Could not work out the tables. Try again, or press Shuffle.`);
      } finally {
        setBusy(null);
      }
    }, 30);
  };

  // P1430: Start (or Next round) proposes the tables first; nothing is saved until "Start now".
  const openPreview = () => {
    setNotice(null);
    setError(null);
    const roundNo = nextNo;
    const ids = poolIds(roundNo, chosen);
    if (ids.length < 2) {
      setError(chosen ? t`Choose at least two people to sit.` : t`Waiting for at least two people in the room.`);
      return;
    }
    const stop = chosen ? null : mm.guardOpen();
    if (stop) {
      setError(stop);
      return;
    }
    // One demo table means one table (Codex review): more people than a table seats would split it.
    if (chosen && ids.length > settings.groupSize) {
      setError(t`One demo table seats ${settings.groupSize}. Choose fewer people, or a bigger group.`);
      return;
    }
    group(() => setPreview({ roundNo, demo: !!chosen, seats: compute(roundNo, chosen, 0), ids, shuffle: 0, changed: null }));
  };

  const shufflePreview = () => {
    if (!preview) return;
    const shuffle = preview.shuffle + 1;
    group(() => setPreview({ ...preview, shuffle, seats: compute(preview.roundNo, preview.demo ? chosen : null, shuffle), changed: null }));
  };

  // A Demo is one round's choice: the next round seats the room again (its minutes were never saved).
  const afterStart = (roundNo: number, demo: boolean) => {
    pendingRef.current = roundNo;
    setPendingNo(roundNo);
    setPreview(null);
    if (!demo) return;
    setChosen(null);
    setPairHint(null);
  };

  const startPreview = async () => {
    if (!preview || busy) return;
    const only = preview.demo ? chosen : null;
    const label = preview.demo ? t`Demo` : rn.next(state.rounds, false);
    // Re-read who is here at the moment of Start, not as of the last 4-second poll (Codex review):
    // never start an arrangement that seats someone who left, or leaves out someone who arrived.
    setBusy('saving');
    const fresh = await withDeadline(getRoundPresence(event.id), 3_000).catch(() => presence);
    setBusy(null);
    const ids = poolIds(preview.roundNo, only, fresh);
    const changed = whoChanged(preview.ids, ids, names);
    if (changed) {
      setPresence(fresh); // the preview effect rebuilds the tables and names who changed
      return;
    }
    const { roundNo, seats: planned, demo } = preview;
    const plannedKeys = seatKeys(planned);
    const roundTag =
      !demo && settings.matchTag.trim() && settings.matchTag.trim() !== event.statementTag ? settings.matchTag.trim() : null;
    startingRef.current = true;
    void run(
      async signal => {
        const id = await hostStartRound(event.id, roundNo, mm.active && !demo ? MASTERMIND_GROUP_SIZE : settings.groupSize, planned, minutes, swapAtHalf, signal, {
          matchTag: roundTag,
          showcase: demo,
        });
        afterStart(roundNo, demo);
        return id;
      },
      // The answer was lost, or the start was refused: did OUR arrangement land? A round with other
      // seats is another host device's start, not ours (Codex + Opus review).
      signal => getRoundSeatKeys(event.id, roundNo, signal).then(keys => {
        if (!keys) return false;
        if (keys.join() === plannedKeys.join()) {
          afterStart(roundNo, demo);
        } else {
          setPreview(null);
          setNotice(t`${label} was started on another device.`);
        }
        return true;
      }),
    ).finally(() => {
      startingRef.current = false;
    });
  };

  // "Suggest pair": the two among the chosen whose positions are furthest apart (founder walkthrough 9).
  const suggestPair = () => {
    if (!chosen) return;
    const ids = [...chosen];
    let best: { a: string; b: string; gap: number } | null = null;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const g = gap(ids[i], ids[j]);
        if (g !== null && (!best || g > best.gap)) best = { a: ids[i], b: ids[j], gap: g };
      }
    }
    if (!best) {
      setPairHint(t`No two of them have answered the same statements yet.`);
      return;
    }
    setChosen(new Set([best.a, best.b]));
    setPairHint(t`Biggest gap: ${shortName(names.get(best.a) ?? '')} and ${shortName(names.get(best.b) ?? '')}.`);
  };

  const setWhoPlays = (demo: boolean) => {
    if (demo === !!chosen) return;
    setChosen(demo ? new Set() : null);
    setPairHint(null);
    if (demo) setDemoMinutes(DEMO_MINUTES);
    else setSettings(mm.active ? { ...settings, mastermindMinutes: MASTERMIND_MINUTES } : { ...settings, minutes: STANDARD_MINUTES });
  };

  const commitSeats = (next: Seat[] | (() => Seat[]), label: string) => {
    if (!round) return;
    const before = seats.map(({ id, table, role }) => ({ id, table, role }));
    void run(async signal => {
      await hostSetRoundSeats(round.id, typeof next === 'function' ? next() : next, signal);
      setUndoStack(stack => [...stack, { roundId: round.id, seats: before, label }]);
    });
  };

  const seatOf = new Map(seats.map(s => [s.id, s]));
  const isOut =(id: string) => !!presence.get(id)?.leftAt;
  const waiting = members.filter(m => !seatOf.has(m.id) && !isOut(m.id));
  const outside = members.filter(m => !seatOf.has(m.id) && isOut(m.id));
  const here = members.filter(m => !isOut(m.id));

  // Tap a name: it lifts, and the bar offers what can be done with it. Tapping a second seated
  // name trades the two seats (variant A); "Out" / "Back in" is the only presence control —
  // out until the host brings them back (founder: one state, not "sit out" plus "left").
  const onTap = (id: string) => {
    if (!lifted) return setLifted(id);
    if (lifted === id) return setLifted(null);
    if (seatOf.has(lifted) && seatOf.has(id) && !isOut(lifted) && !isOut(id)) {
      const label = `${shortName(names.get(lifted) ?? '')} ↔ ${shortName(names.get(id) ?? '')}`;
      commitSeats(swapSeats(seats, lifted, id), label);
      return setLifted(null);
    }
    setLifted(id);
  };

  const undo = () => {
    const last = undoStack[undoStack.length - 1];
    if (!round || !last || last.roundId !== round.id) return;
    void run(async signal => {
      await hostSetRoundSeats(round.id, last.seats, signal);
      setUndoStack(stack => stack.slice(0, -1));
    });
  };

  const setOut = (memberId: string, out: boolean) =>
    void (async () => {
      setError(null);
      try {
        await hostSetRoundPresence(event.id, memberId, out, null);
        await refreshPresence();
      } catch {
        setError(t`That didn’t save. Try again.`);
      }
    })();

  const hasObserver = seats.some(s => s.role === 'observer');
  const timing = round ? roundTiming(round) : null;
  const clock = round && timing ? roundClock(round.startedAt, now, hasObserver, timing) : null;
  // The whole round's time left, beside the part's (founder: "time left per sub-round vs total").
  const roundLeftMs = clock ? (clock.phase === 'seating' ? clock.phaseRemainingMs : 0) + clock.talkRemainingMs : 0;
  // The mastermind never shows the host at a table: the pool is built from `members` (which leaves the host out), and this
  // keeps a seat of the host's own, if one ever existed, off every grid and out of the silent-table count.
  const hostSeatIds = new Set(roster.filter(m => m.profileId === event.hostId).map(m => m.id));
  const withoutHost = <T extends { id: string }>(list: T[]): T[] => (mm.active && hostSeatIds.size > 0 ? list.filter(s => !hostSeatIds.has(s.id)) : list);
  const shownSeats = withoutHost(seats);
  const silentNos = mm.active && round && timing ? silentTables(shownSeats, id => mm.recordingOf(id) === 'words', new Date(round.startedAt).getTime() + timing.seatingMs + timing.readingMs, now) : [];
  const mmBefore = mm.active && !round && !ended;
  // A round has ended, the evening has not: what is offered is the next round's tables or the evening's end.
  const mmBetween = mmBefore && state.rounds.length > 0;
  const canEndEvening = !!round || (mm.active && state.rounds.length > 0 && !ended);
  const roundTitle = ended ? t`Evening ended` : round ? rn.name(state.rounds, round) : mmBetween && lastRound ? t`${rn.name(state.rounds, lastRound)} ended` : null;

  // After time is up the host may still give more time while the round is open: the server extends the round's last part (observer, else the talking part's end) so one minute remains; the part named here is the same one.
  const extend = () => {
    if (!round || !clock || (clock.phase === 'over' && !mm.active)) return;
    const phase = clock.phase === 'over' ? (hasObserver && (timing?.observerMs ?? 0) > 0 ? 'observer' : 'second') : clock.phase;
    void run(signal => hostExtendRound(round.id, phase, signal));
  };
  // "−1 min" (founder walkthrough 6): the server takes a minute off the part running now, never
  // more than what is left of it.
  const shorten = () => {
    if (!round || !clock || clock.phase === 'over') return;
    void run(signal => hostShortenRound(round.id, signal));
  };

  const canSwap = (id: string) =>
    !!lifted && lifted !== id && seatOf.has(lifted) && seatOf.has(id) && !isOut(lifted) && !isOut(id);
  const liftedActions = lifted ? (
    <span className="mt-1.5 flex w-full items-center justify-center">
      <button
        type="button"
        onClick={() => {
          setOut(lifted, !isOut(lifted));
          setLifted(null);
        }}
        className={cn(
          'min-h-10 rounded-md bg-white px-2.5 text-xs font-semibold lg:text-sm',
          isOut(lifted) ? 'text-blue-700' : 'text-red-600',
        )}
        data-testid="host-mark-left"
      >
        {isOut(lifted) ? t`Back in` : mm.active ? t`Mark out` : t`Out`}
      </button>
      {/* Cancel sits in the tile's corner, away from Out — side by side, ✕ read as a second
          "remove" (visual QA). Tapping the face cancels too. */}
      <button
        type="button"
        onClick={() => setLifted(null)}
        className="absolute right-0 top-0 grid h-8 w-8 place-items-center rounded-md text-white/80 hover:text-white"
        aria-label={t`Cancel`}
        data-testid="host-lift-cancel"
      >
        <X className="h-4 w-4" />
      </button>
    </span>
  ) : null;
  // The host decides how many rounds to run; "End the evening" (walkthrough 8) sits at the
  // bottom of the controls column, away from this button (walkthrough 9).
  const hasNext = !ended && nextNo <= MAX_ROUNDS;
  // P1430: the next round's name — "Demo" when the host chose who sits, else the next counted round.
  const nextLabel = rn.next(state.rounds, !!chosen);
  const startLabel = chosen ? t`Start the Demo` : t`Start ${nextLabel.toLowerCase()}`;
  // The mastermind's button says what it does: it opens a proposal, and the running round keeps running until "Start now".
  // ONE primary slot whose label follows the state: End round N while a round runs, then the next round's tables. The cap never hides End round.
  // [FOUNDER DECISION: copy, proposed] With fewer than two canvases shared the button says "Seat tables anyway".
  const seatAnyway = mm.active && mm.ready && mm.canvasCount < 2;
  const primaryLabel = mm.active ? (round ? t`End ${rn.name(state.rounds, round).toLowerCase()}` : seatAnyway ? t`Seat tables anyway` : t`Preview ${nextLabel.toLowerCase()} tables`) : round ? t`Next round` : startLabel;
  const primary = mm.active && round
    ? { label: primaryLabel, action: () => void run(() => mm.endRound()) }
    : hasNext ? { label: primaryLabel, action: openPreview } : null;
  const pastRounds = state.rounds.filter(r => r.id !== round?.id);
  // The table's 9 rounds count every Demo and every Reopen (spec Non-Goal: the cap stays).
  const atCap = nextNo > MAX_ROUNDS;

  return (
    <div className="mx-auto w-full max-w-lg lg:max-w-6xl px-4 pt-4 pb-16" data-testid="host-panel">
      <div className="flex items-start justify-between gap-3">
        {/* Back returns the way the host came (the event page opened this): a POP, so the event's own Back does
            not land here again; a cold arrival (a bookmark, the screen link) goes to the event, replaced. */}
        <FocusHeader fallback={`/events/${slug}`} />
        {/* Outline, not filled: the one filled button on this page is Next round (founder asked). */}
        <Button asChild variant="outline" size="sm" className="min-h-11 gap-1.5 border-blue-200 text-blue-700 hover:bg-blue-50 hover:text-blue-800">
          <a href={`/events/${slug}/host?view=screen`} target="_blank" rel="noopener noreferrer" data-testid="host-screen-link">
            <Monitor className="h-4 w-4" /> <Trans>Screen</Trans>
          </a>
        </Button>
      </div>

      {/* Desktop: the room on the left, the controls on the right (founder, 2026-10-04). On a
          phone the controls come first — the button is what the host reaches for. */}
      <div className={cn('lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-8', mm.active && 'lg:grid-rows-[auto_1fr]')}>
        {/* On a phone the whole page scrolls as one (founder walkthrough 9: a pinned clock card
            took most of the screen and only parts moved). Settings live in their own card below. */}
        <section
          className={cn(
            'rounded-xl border border-border bg-card p-4 shadow-sm lg:order-2 lg:col-start-2',
            // The preview can be taller than the screen: pinned, its Start would be out of reach.
            !preview && 'lg:sticky lg:top-[calc(6rem+env(safe-area-inset-top))]',
          )}
          data-testid="host-controls"
        >
          {!preview && countedRounds(state.rounds) === 0 && <EventFlowRow eventId={event.id} flow={flow} onChanged={chooseFlow} />}
          <p className="text-sm font-medium text-muted-foreground">
            {roundTitle && <span data-testid="host-round-title">{roundTitle}</span>}
            {roundTitle && !ended && ' · '}
            {!ended && <span data-testid="host-room-count"><Trans>{here.length} in the room</Trans></span>}
          </p>
          {clock && timing && (
            <div className="mt-1 space-y-3">
              {/* Clock and −1/+1 share one row that never wraps; the part line sits below at full
                  width. When they shared a wrapping row, the ticking text's width moved the buttons
                  up and down every second (founder walkthrough 9). */}
              <div className={cn('flex items-center justify-between gap-3', mm.active && 'max-[374px]:flex-col max-[374px]:items-start')}>
                <div className={mm.active ? 'shrink-0' : 'min-w-0'}>
                  <ClockNumber clock={clock} />
                </div>
                <div className="flex shrink-0 gap-1.5">
                  {clock.phase !== 'over' && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={mm.active ? 'min-h-11' : 'min-h-10'}
                      onClick={shorten}
                      disabled={!!busy}
                      data-testid="host-shorten"
                    >
                      <Trans>−1 min</Trans>
                    </Button>
                  )}
                  {(clock.phase !== 'over' || mm.active) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className={mm.active ? 'min-h-11' : 'min-h-10'}
                      onClick={extend}
                      disabled={!!busy}
                      data-testid="host-extend"
                    >
                      <Trans>+1 min</Trans>
                    </Button>
                  )}
                </div>
              </div>
              {clock.phase !== 'over' && (
                <p className="text-sm" data-testid="host-part">
                  <span className="font-medium">{mm.active ? SCREEN_PART_NAME[clock.phase] : clock.phase === 'first' && !timing.split ? t`Talk` : PART_NAME[clock.phase]}</span>
                  {/* ONE countdown (the big clock above): the mastermind's status line names the part only. */}
                  {!mm.active && <span className="whitespace-nowrap text-muted-foreground"> · <Trans>{formatClock(roundLeftMs)} left in round</Trans></span>}
                </p>
              )}
              <PhaseStrip clock={clock} timing={timing} hasObserver={hasObserver} />
            </div>
          )}
          {preview && (
            <RoundPreview
              label={preview.demo ? t`Demo` : rn.next(state.rounds, false)}
              preview={preview}
              byId={byId}
              marksFor={previewMarksFor}
              busy={busy}
              onSwap={(a, b) => setPreview({ ...preview, seats: swapSeats(preview.seats, a, b), changed: null })}
              onShuffle={shufflePreview}
              onStart={startPreview}
              onBack={() => setPreview(null)}
              labels={mm.active && !preview.demo ? COLUMN_LABELS : undefined}
              gridTitle={mm.active && !preview.demo ? tablesProposedTitle(rn.next(state.rounds, false)) : undefined}
              notes={mm.active && !preview.demo ? <MastermindPreviewNotes roundNo={preview.roundNo} seats={preview.seats} ids={preview.ids} shuffle={preview.shuffle} host={mm} name={id => shortName(names.get(id) ?? t`Someone`)} firstName={id => firstName(names.get(id) ?? t`Someone`)} optedOut={isOptedOut} /> : undefined}
            />
          )}
          {!preview && (<>
          {primary && justStarted && !busy && round && (
            // The start lock: a few seconds with nothing to press, and the button's place says why.
            <p className="mt-4 flex min-h-12 items-center justify-center text-base text-muted-foreground" data-testid="host-just-started">
              <Trans>{rn.name(state.rounds, round)} started</Trans>
            </p>
          )}
          {ended && nextNo <= MAX_ROUNDS && (
            // Walkthrough 9 (founder): ending is undoable. Reopening starts a fresh round, so every
            // phone leaves Close for its new table; past rounds, answers and feedback stay as they are.
            <Button
              type="button"
              variant="outline"
              className="mt-4 w-full min-h-12 text-base"
              onClick={openPreview}
              disabled={!!busy || !loaded || pendingNo !== null}
              data-testid="host-reopen"
            >
              {busy === 'grouping' ? t`Grouping…` : busy === 'saving' ? t`Saving…` : t`Reopen: ${startLabel.charAt(0).toLowerCase()}${startLabel.slice(1)}`}
            </Button>
          )}
          {primary && round && confirmNext && !justStarted && clock && clock.phase !== 'over' && (
            // Walkthrough 9 (reviews): time is still on the clock — one more tap, never a dialog.
            <div className="mt-4 rounded-lg border border-border p-3 text-sm" data-testid="host-next-confirm">
              <p>
                {mm.active
                  ? t`${formatClock(roundLeftMs)} left in this round. End it now? Talk after this is not part of it.`
                  : t`${formatClock(roundLeftMs)} left in this round. Set up the next one now?`}
              </p>
              <div className="mt-2 flex gap-2">
                <Button
                  type="button"
                  className="min-h-11 bg-blue-500 hover:bg-blue-600 text-white"
                  disabled={!!busy}
                  onClick={() => { setConfirmNext(false); primary.action(); }}
                  data-testid="host-next-yes"
                >
                  {mm.active ? primary.label : t`Yes, next round`}
                </Button>
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => setConfirmNext(false)}>
                  <Trans>Keep going</Trans>
                </Button>
              </div>
            </div>
          )}
          {primary && (!justStarted || busy) && !(round && confirmNext && clock && clock.phase !== 'over') && (
            <Button
              type="button"
              className="mt-4 h-auto min-h-12 w-full whitespace-normal py-2 text-center text-base"
              onClick={round && clock && clock.phase !== 'over' ? () => setConfirmNext(true) : primary.action}
              disabled={!!busy || !loaded || pendingNo !== null}
              data-testid="host-primary"
            >
              {busy === 'grouping' ? t`Grouping…` : busy === 'saving' ? t`Saving…` : primary.label}
            </Button>
          )}
          </>)}
          {atCap && (
            <p className="mt-4 text-sm text-muted-foreground" data-testid="host-round-cap">
              <Trans>{MAX_ROUNDS} rounds is the most one event holds. The Demo and reopened rounds count.</Trans>
            </p>
          )}
          {notice && !preview && (
            <p role="status" className="mt-3 text-sm text-muted-foreground" data-testid="host-notice">
              {notice}
            </p>
          )}
          {canEndEvening && !preview && (
            // Walkthrough 9 (founder): small and centred right under Next round, behind its confirm.
            <div className="mt-1 text-center" data-testid="host-end-area">
          {canEndEvening && !confirmEnd && (
            <button
              type="button"
              onClick={() => setConfirmEnd(true)}
              disabled={!!busy}
              className="mt-2 inline-flex min-h-10 items-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:opacity-50"
              data-testid="host-end-evening"
            >
              <Trans>End the evening</Trans>
            </button>
          )}
          {canEndEvening && confirmEnd && (
            <div className="mt-2 rounded-lg border border-border p-3 text-left text-sm" data-testid="host-end-confirm">
              <p><Trans>End the evening? Every phone moves to the closing screen.</Trans></p>
              <div className="mt-2 flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-10"
                  disabled={!!busy}
                  onClick={() => {
                    setConfirmEnd(false);
                    void run(() => (mm.active ? mm.endEvening() : hostEndRounds(event.id)));
                  }}
                  data-testid="host-end-yes"
                >
                  <Trans>End it</Trans>
                </Button>
                <Button type="button" variant="ghost" className="min-h-10" onClick={() => setConfirmEnd(false)}>
                  <Trans>Keep going</Trans>
                </Button>
              </div>
            </div>
          )}
            </div>
          )}
          {(state.rounds.length > 0 || mm.eveningOver) && !preview && !confirmReset && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                disabled={!!busy}
                className="mt-2 inline-flex min-h-10 items-center text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground disabled:opacity-50"
                data-testid="host-reset-rounds"
              >
                <Trans>Reset rounds</Trans>
              </button>
            </div>
          )}
          {(state.rounds.length > 0 || mm.eveningOver) && !preview && confirmReset && (
            <div className="mt-2 rounded-lg border border-border p-3 text-left text-sm" data-testid="host-reset-confirm">
              <p className="font-semibold"><Trans>Reset all rounds?</Trans></p>
              <p className="mt-1">
                <Trans>This deletes every round of this event: the seating, the round chats and the round transcripts. Registrations, the waiting list, feedback, the rest of the event chat and everyone's canvases stay. People go back to the start, and you can start round 1 again. This cannot be undone.</Trans>
              </p>
              <div className="mt-2 flex gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  className="min-h-10"
                  disabled={!!busy}
                  onClick={() => {
                    void run(async () => {
                      await hostResetRounds(event.id);
                      // Only once the server has deleted them: the rounds the page holds are gone, so nothing keyed to
                      // them may linger. A failed reset keeps the confirm box, the undo history and any pending start.
                      setConfirmReset(false);
                      setUndoStack([]);
                      setLifted(null);
                      setConfirmNext(false);
                      setConfirmEnd(false);
                      setPendingNo(null);
                      pendingRef.current = null;
                      setNotice(null);
                      await Promise.all([refresh(), mm.refresh()]);
                    });
                  }}
                  data-testid="host-reset-yes"
                >
                  {busy ? t`Resetting…` : t`Reset rounds`}
                </Button>
                <Button type="button" variant="ghost" className="min-h-10" disabled={!!busy} onClick={() => setConfirmReset(false)}>
                  <Trans>Cancel</Trans>
                </Button>
              </div>
            </div>
          )}
          {error && (
            <p role="alert" className="mt-2 text-sm text-red-600">
              {error}
            </p>
          )}
        </section>

          {hasNext && !preview && (
            <details className="group mt-3 rounded-xl border border-border bg-card px-4 py-1 shadow-sm lg:order-3 lg:col-start-2" data-testid="host-settings">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm text-muted-foreground [&::-webkit-details-marker]:hidden">
                <Trans>Next round settings</Trans>
                <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
              </summary>
              {/* P1430 (founder walkthrough 9): three groups — who plays, the format, the matching. */}
              <div className="mt-2 space-y-5 border-t border-border pb-3 pt-3">
                {!mm.active && (
                <SettingsGroup title={t`Who plays`}>
                  <Segmented
                    label={t`Who plays`}
                    testId="host-who-plays"
                    value={chosen ? 'demo' : 'all'}
                    options={[
                      ['all', t`All tables`, 'host-who-all'],
                      ['demo', t`One demo table`, 'host-who-demo'],
                    ]}
                    onChange={v => setWhoPlays(v === 'demo')}
                  />
                  {chosen && (
                    <div className="space-y-2" data-testid="host-choose">
                      <p className="text-xs text-muted-foreground" data-testid="host-choose-count">
                        <Trans>{chosen.size} of {settings.groupSize} chosen · everyone else watches</Trans>
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {/* Volunteers (confirmed recorders) first: they are who the host asks. */}
                        {[...here]
                          .sort((a, b) => Number(!!b.profileId && recorderProfiles.has(b.profileId)) - Number(!!a.profileId && recorderProfiles.has(a.profileId)))
                          .map(m => {
                            const on = chosen.has(m.id);
                            // One table: once it is full, only a chosen name can be tapped (to free a seat).
                            const full = !on && chosen.size >= settings.groupSize;
                            const volunteer = !!m.profileId && recorderProfiles.has(m.profileId);
                            return (
                              <button
                                key={m.id}
                                type="button"
                                aria-pressed={on}
                                disabled={full}
                                onClick={() => {
                                  setPairHint(null);
                                  setChosen(prev => {
                                    const next = new Set(prev ?? []);
                                    if (on) next.delete(m.id);
                                    else next.add(m.id);
                                    return next;
                                  });
                                }}
                                className={cn(
                                  'inline-flex min-h-11 items-center gap-1 rounded-full border px-3 text-sm',
                                  on ? 'border-blue-500 bg-blue-50 font-medium text-blue-700' : 'border-border bg-background text-muted-foreground',
                                  full && 'cursor-not-allowed opacity-50',
                                )}
                                data-testid="host-choose-person"
                                data-volunteer={volunteer ? 'true' : undefined}
                              >
                                {volunteer && <Mic className="h-3.5 w-3.5" aria-label={t`Volunteer`} />}
                                {shortName(m.displayName)}
                              </button>
                            );
                          })}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11"
                          onClick={() => {
                            setPairHint(null);
                            setChosen(new Set(here.filter(m => m.profileId && recorderProfiles.has(m.profileId)).map(m => m.id)));
                          }}
                          data-testid="host-choose-recorders"
                        >
                          <Trans>Volunteers</Trans>
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="min-h-11"
                          onClick={suggestPair}
                          disabled={chosen.size < 2}
                          data-testid="host-suggest-pair"
                        >
                          <Trans>Suggest pair (biggest gap)</Trans>
                        </Button>
                      </div>
                      {pairHint && (
                        <p className="text-xs text-muted-foreground" data-testid="host-pair-hint">
                          {pairHint}
                        </p>
                      )}
                    </div>
                  )}
                </SettingsGroup>
                )}

                <SettingsGroup title={t`Format`}>
                  {!mm.active && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm"><Trans>Group size</Trans></span>
                    <div className="inline-flex rounded-lg bg-muted p-1">
                      {([2, 3, 4] as const).map(size => (
                        <button
                          key={size}
                          type="button"
                          aria-pressed={settings.groupSize === size}
                          onClick={() => setSettings({ ...settings, groupSize: size })}
                          className={cn(
                            'min-h-10 min-w-11 rounded-md text-sm',
                            settings.groupSize === size ? 'bg-white font-semibold shadow-sm' : 'text-muted-foreground',
                          )}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                  </div>
                  )}
                  {/* Walkthrough 7: two named choices instead of a checkbox — the minutes below follow
                      it ("Speaker N min" each, or one "Talk N min"). */}
                  {!mm.active && <Segmented
                    label={t`How the pair talk`}
                    testId="host-split-speakers"
                    value={settings.splitSpeakers ? 'split' : 'one'}
                    options={[
                      ['split', t`Swap at half time`, 'host-split-on'],
                      ['one', t`One talk`, 'host-split-off'],
                    ]}
                    onChange={v => {
                      const split = v === 'split';
                      setSettings({ ...settings, splitSpeakers: split });
                      // An odd "Talk" leaves half minutes per speaker; swapping shows whole
                      // minutes, so store what it shows (Codex review).
                      if (split) setMinutes({ ...minutes, speakerS: Math.max(60, Math.round(minutes.speakerS / 60) * 60) });
                    }}
                  />}
                  <div className="space-y-1" data-testid="host-minutes">
                    {MINUTE_FIELDS.filter(f => (f.key !== 'observerS' || settings.groupSize > 2 || mm.active) && (!mm.active || f.key === 'speakerS' || f.key === 'observerS')).map(f => {
                      // One talk: the speaker row is the whole talk — both halves, stored as two equal
                      // parts so the round clock and the server keep one shape (roundTiming adds them).
                      const factor = f.key === 'speakerS' && !swapAtHalf ? 2 : 1;
                      const label = minuteRowLabel(mm.active, f.key, factor === 2, f.label);
                      const value = (minutes[f.key] ?? 0) * factor;
                      const set = (next: number) =>
                        setMinutes({ ...minutes, [f.key]: Math.min(f.max * factor, Math.max(f.min * factor, next)) / factor });
                      const unit = f.step < 60 ? t`${f.step} seconds` : t`one minute`;
                      return (
                        <div key={f.key} className="flex items-center justify-between gap-3">
                          <span className="text-sm">{label}</span>
                          <div className="inline-flex items-center gap-1">
                            <Button type="button" variant="outline" size="sm" className="h-11 w-11 p-0" onClick={() => set(value - f.step * factor)} disabled={value <= f.min * factor} aria-label={t`${label}: ${unit} less`}>
                              <Minus className="h-4 w-4" />
                            </Button>
                            <span className="w-16 text-center text-sm tabular-nums" data-testid={`host-minutes-${f.key}`}>
                              {formatSeconds(value)}
                            </span>
                            <Button type="button" variant="outline" size="sm" className="h-11 w-11 p-0" onClick={() => set(value + f.step * factor)} disabled={value >= f.max * factor} aria-label={t`${label}: ${unit} more`}>
                              <Plus className="h-4 w-4" />
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </SettingsGroup>

                {/* Matching only means something when the whole room is grouped; a Demo seats the
                    chosen on the event's own set. */}
                {!chosen && !mm.active && (
                  <SettingsGroup title={t`Matching`}>
                    {(
                      [
                        ['recorders', t`Recorders together`],
                        ['gap', t`Disagreement gap`],
                        ['unmet', t`Haven’t met yet`],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="flex min-h-11 items-center gap-3 text-sm">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-blue-500"
                          checked={settings.toggles[key]}
                          onChange={e => setSettings({ ...settings, toggles: { ...settings.toggles, [key]: e.target.checked } })}
                        />
                        {label}
                      </label>
                    ))}
                    {/* Label above, so the select gets the full width and long set names show whole. */}
                    <label className="block text-sm">
                      <span className="mb-1 block"><Trans>Match on</Trans></span>
                      <select
                        className="min-h-11 w-full rounded-md border border-border bg-background px-2 text-base md:text-sm"
                        value={settings.matchTag.trim() || event.statementTag || ''}
                        onChange={e => setSettings({ ...settings, matchTag: e.target.value === event.statementTag ? '' : e.target.value })}
                        data-testid="host-match-tag"
                      >
                        {!event.statementTag && <option value="">{t`Choose a set`}</option>}
                        {/* A tag stored from before the list (or since removed from it) stays selectable. */}
                        {[...new Set([...matchOptions, settings.matchTag.trim()].filter(Boolean))].map(tag => (
                          <option key={tag} value={tag}>
                            {tag === event.statementTag ? t`${eventTopic(event.title)} (this event)` : setLabel(tag)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </SettingsGroup>
                )}
              </div>
            </details>
          )}

        <div className="min-w-0 lg:order-1 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {!ended && (
            <section className="mt-5 space-y-4 lg:mt-0" data-testid="host-people">
              {/* The mastermind shows each person once per phase: before round 1 one list of people (then the
                  waiting list); in a round the tables, then only people with no table. */}
              {mm.active && <MastermindWarning host={mm} />}
              {mm.active && round && <SilentTablesBanner nos={silentNos} />}
              {round && clock && shownSeats.length > 0 && (
                <TablesGrid
                  seats={shownSeats}
                  byId={byId}
                  phase={clock.phase}
                  split={timing?.split ?? true}
                  marksFor={tableMarksFor}
                  lifted={lifted}
                  isOut={isOut}
                  canSwap={canSwap}
                  actions={liftedActions}
                  onTap={onTap}
                  labels={mm.active ? COLUMN_LABELS : undefined}
                  silentTableNos={silentNos}
                  title={mm.active ? tablesNowTitle(rn.name(state.rounds, round)) : undefined}
                />
              )}
              {mm.active && mmBefore && !preview && (
                <>
                  <MastermindPeople title={t`People`} members={waiting} host={mm} onMarkOut={id => setOut(id, true)} optedOut={isOptedOut} />
                  <EventWaitlistList eventId={event.id} isHost excludeProfileId={event.hostId} refreshKey={waitingKey} onAdded={() => void mm.refresh()} />
                </>
              )}
              {mm.active && round && waiting.length > 0 && (
                <MastermindPeople title={t`Not at a table`} members={waiting} host={mm} locked={!!preview} connector={false} optedOut={isOptedOut} onMarkOut={id => setOut(id, true)} />
              )}
              {!mm.active && <PeopleGroup
                title={round ? t`Next round` : t`Here`}
                people={waiting}
                lifted={lifted}
                marksFor={marksFor}
                hideCount={!round}
                actions={liftedActions}
                onTap={onTap}
                action={
                  round && !mm.active && waiting.length > 0 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="min-h-10"
                      disabled={!!busy}
                      onClick={() => commitSeats(seatLate(seats, waiting.map(m => m.id)), t`seat now`)}
                      data-testid="host-seat-now"
                    >
                      <Trans>Seat now</Trans>
                    </Button>
                  ) : null
                }
              />}
              <PeopleGroup title={t`Out`} people={outside} lifted={lifted} marksFor={marksFor} out actions={liftedActions} onTap={onTap} />

              {!lifted && round && undoStack.length > 0 && (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button type="button" variant="outline" size="sm" className={mm.active ? 'min-h-11' : 'min-h-10'} onClick={undo} disabled={!!busy} data-testid="host-undo">
                    <Undo2 className="h-3.5 w-3.5" /> <Trans>Undo {undoStack[undoStack.length - 1]?.label}</Trans>
                  </Button>
                </div>
              )}
            </section>
          )}

          {pastRounds.length > 0 && (
            // One line until opened (founder walkthrough 6): the rounds behind are rarely needed.
            <details className="group/past mt-6 rounded-xl border border-border bg-card px-4 py-2" data-testid="host-past-rounds">
              <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm [&::-webkit-details-marker]:hidden">
                <span className="font-medium"><Trans>Past rounds</Trans></span>
                <span className="text-muted-foreground tabular-nums">{pastRounds.length}</span>
                <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground transition-transform group-open/past:rotate-180" />
              </summary>
              <div className="space-y-2 pb-2 pt-1">
              {[...pastRounds].reverse().map(r => {
                const past = withoutHost(state.seatsByRound.get(r.id) ?? []);
                const tapped = past.filter(s => s.confirmedAt).length;
                return (
                  <details key={r.id} className="group rounded-xl border border-border bg-card px-4 py-2">
                    <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 text-sm [&::-webkit-details-marker]:hidden">
                      <span className="font-medium">{rn.name(state.rounds, r)}</span>
                      {/* The mastermind has no "we're seated" tap, so it would always read "0 of N tapped in". */}
                      {!mm.active && (
                        <span className="text-muted-foreground tabular-nums">
                          <Trans>{tapped} of {past.length} tapped in</Trans>
                        </span>
                      )}
                      <ChevronDown className="ml-auto h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="pb-2 pt-1">
                      <TablesGrid seats={past} byId={byId} phase="seating" marksFor={mm.active ? pastMarksFor : undefined} labels={mm.active ? COLUMN_LABELS : undefined} />
                    </div>
                  </details>
                );
              })}
              </div>
            </details>
          )}
        </div>
      </div>
    </div>
  );
}

export default EventHostPage;
