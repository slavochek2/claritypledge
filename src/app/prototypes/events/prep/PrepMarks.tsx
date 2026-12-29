/**
 * @file PrepMarks.tsx
 * @description P1386 — the host's two small marks after a person's name, in the event page's
 * Participants list and in the room (/meet) roster: ✓ prepared, 🎙 recording volunteer (with or
 * without a USB-C mic to hand out). Host only: the data comes from get_event_prep_host_view, which
 * refuses anyone but the event's host. Replaces P1336's separate Preparation card (founder,
 * 2026-10-01: "same similar small thing, we don't need extra categories").
 *
 * Each mark is a Popover opened by tap (phone) or hover (desktop) — MobileTooltip opens on hover
 * and long-press only, so a tap on a phone explained nothing (P1336 review 2026-10-01).
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf } from '@/i18n/copy';
import { plural, t } from '@lingui/core/macro';
import { useEffect, useState, type ReactNode } from 'react';
import { Check, MapPin, Mic } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { getPrepHostView, type HostPrepRow } from '@/app/data/event-prep-service';
import { getEventArrivals } from '@/app/data/event-arrival-service';
import { arrivedLabel } from '../arrival/arrival-text';

export type MarkMic = 'own' | 'usbc' | 'lightning' | 'other';

export interface PrepMarkState {
  prepared: boolean;
  /** The volunteer's mic: 'own' = brings their own; the rest = needs one, by connector ('other' = not USB-C or Lightning, or unsure). */
  mic: MarkMic | null;
  /** P1380: when they tapped "I'm here" (self-reported arrival), or null. */
  arrivedAt?: string | null;
}

export const PREPARED_COPY = copyOf(() => ({ hint: t`Prepared for the event` }));
export const MIC_HINTS = copyOf(() => ({
  own: t`Brings own mic`,
  usbc: t`Needs a USB-C mic`,
  lightning: t`Needs a Lightning mic`,
  other: t`Needs a mic: other or unknown connector`,
} as const satisfies Record<MarkMic, string>));
/** The small letter after the two overlapping mics: which connector the host would need. */
const MIC_LETTER = { usbc: 'C', lightning: 'L', other: '?' } as const;

const isMarkMic = (v: string | null): v is MarkMic => v === 'own' || v === 'usbc' || v === 'lightning' || v === 'other';

/** Profile id → marks, for the people who carry at least one mark. */
export function prepMarksByProfile(rows: HostPrepRow[]): Map<string, PrepMarkState> {
  const marks = new Map<string, PrepMarkState>();
  for (const r of rows) {
    // eligible = consented but not (yet) a recording place (Lightning / other); declined = said no (or the retired "none").
    const volunteer = r.researchState === 'confirmed' || r.researchState === 'eligible';
    const mic = volunteer && isMarkMic(r.micSetup) ? r.micSetup : null;
    const prepared = !!r.completedAt;
    if (prepared || mic) marks.set(r.profileId, { prepared, mic });
  }
  return marks;
}

/** P1380: add each arrival to the marks (a person who only arrived still gets a row of marks). */
export function withArrivals(
  marks: Map<string, PrepMarkState>,
  arrivals: { profileId: string; arrivedAt: string }[] | null,
): Map<string, PrepMarkState> {
  for (const a of arrivals ?? []) {
    const m = marks.get(a.profileId) ?? { prepared: false, mic: null };
    marks.set(a.profileId, { ...m, arrivedAt: a.arrivedAt });
  }
  return marks;
}

/**
 * The host's packing line, or null when nobody needs a mic (the line is then not shown):
 * "Bring 2 USB-C mics, 1 Lightning mic · 1 needs another kind of mic".
 */
export function micLine(marks: ReadonlyMap<string, PrepMarkState>): string | null {
  const count = (k: MarkMic) => [...marks.values()].filter((m) => m.mic === k).length;
  const usbc = count('usbc');
  const lightning = count('lightning');
  const other = count('other');
  const bring = [
    usbc > 0 && plural(usbc, { one: '# USB-C mic', other: '# USB-C mics' }),
    lightning > 0 && plural(lightning, { one: '# Lightning mic', other: '# Lightning mics' }),
  ].filter(Boolean);
  const list = bring.join(', ');
  const parts = [bring.length > 0 && t`Bring ${list}`, other > 0 && plural(other, { one: '# needs another kind of mic', other: '# need another kind of mic' })].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/**
 * The host's marks for one event, or an empty map for everyone else. A failed read keeps what is
 * already shown. `refreshKey` re-reads (the room passes its roster size: a newcomer may have
 * prepared); the room also re-reads once a minute, since people can finish preparing in the room.
 */
export function useHostPrepMarks(
  eventId: string | undefined,
  enabled: boolean,
  { refreshKey, poll = false }: { refreshKey?: unknown; poll?: boolean } = {},
): ReadonlyMap<string, PrepMarkState> {
  const [marks, setMarks] = useState<ReadonlyMap<string, PrepMarkState>>(new Map());
  // Another event's (or a no-longer-host's) marks must never stay on screen. Cleared only when the
  // event or host status changes, not on every re-read, so the room's marks do not flicker.
  useEffect(() => { setMarks(new Map()); }, [eventId, enabled]);
  useEffect(() => {
    if (!eventId || !enabled) return;
    let cancelled = false;
    // P1380: arrivals ride the same read. A failed arrivals read shows the prep marks alone.
    const read = () =>
      Promise.all([getPrepHostView(eventId), getEventArrivals(eventId).catch(() => null)])
        .then(([rows, arrivals]) => { if (!cancelled) setMarks(withArrivals(prepMarksByProfile(rows), arrivals)); })
        .catch(() => { /* keep what is shown */ });
    void read();
    const every = poll ? setInterval(read, 60_000) : undefined;
    return () => { cancelled = true; if (every) clearInterval(every); };
  }, [eventId, enabled, refreshKey, poll]);
  return marks;
}

function HintMark({ label, testId, className, children }: { label: string; testId: string; className: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          onMouseEnter={() => setOpen(true)}
          onMouseLeave={() => setOpen(false)}
          onClick={(e) => e.stopPropagation()}
          aria-label={label}
          className={`-m-3 inline-flex shrink-0 items-center justify-center p-3 ${className}`}
          data-testid={testId}
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top" className="w-auto px-3 py-1.5 text-sm" data-testid="prep-mark-note">
        {label}
      </PopoverContent>
    </Popover>
  );
}

export function PrepMarks({ marks }: { marks: PrepMarkState | undefined }) {
  useLanguage();
  if (!marks || (!marks.prepared && !marks.mic && !marks.arrivedAt)) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1" data-testid="prep-marks">
      {/* From sm up, keeps every row's mic in the same column whether or not the row has a check. On a phone
          the row has no width to spare: names win. */}
      {!marks.prepared && <span className="hidden h-3.5 w-3.5 sm:inline-block" aria-hidden="true" />}
      {marks.prepared && (
        <HintMark label={PREPARED_COPY.hint}testId="prep-mark-prepared" className="text-blue-600 dark:text-blue-400">
          <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
        </HintMark>
      )}
      {marks.mic && (
        // One grey mic = brings their own (nothing to do). Two overlapping dark mics = you hand
        // one out (like WhatsApp's double check), so it reads as the one that needs action; the
        // letter says which connector.
        <HintMark
          label={MIC_HINTS[marks.mic]}
          testId={`prep-mark-mic-${marks.mic}`}
          className={marks.mic === 'own' ? 'text-muted-foreground' : 'text-foreground'}
        >
          {marks.mic === 'own' ? (
            <Mic className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
          ) : (
            <span className="inline-flex items-center" aria-hidden="true">
              <Mic className="h-3.5 w-3.5" strokeWidth={2.5} />
              <Mic className="-ml-2 h-3.5 w-3.5" strokeWidth={2.5} />
              <span className="ml-0.5 text-[10px] font-bold leading-none" data-testid="prep-mark-letter">{MIC_LETTER[marks.mic]}</span>
            </span>
          )}
        </HintMark>
      )}
      {marks.arrivedAt && (
        // P1380: here in person (they tapped "I'm here"); the time is in the hint.
        <HintMark label={arrivedLabel(marks.arrivedAt)} testId="prep-mark-arrived" className="text-foreground">
          <MapPin className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden="true" />
        </HintMark>
      )}
    </span>
  );
}

export type OptIn = 'in' | 'out' | 'undecided';
export interface HostOptIn {
  state: OptIn;
  /** "Understood at N/10" — the number given with the answer, as the room shows it. */
  rating: number | null;
}

/**
 * P1337 walkthrough 9 (founder): the host sees the principle answers on the EVENT page, grouped like
 * the room's roster (Opted in / Opted out / Undecided, each with its number) — never in the room
 * itself, which is on the projector. The room's answer wins when there is one: the room writes back
 * to an existing preparation (P1336), but someone who answered only in the room has none (P1429).
 * No answer anywhere = Undecided.
 */
export function optInsByProfile(rows: HostPrepRow[]): Map<string, HostOptIn> {
  const out = new Map<string, HostOptIn>();
  for (const r of rows) {
    if (r.roomOptedIn != null) out.set(r.profileId, { state: r.roomOptedIn ? 'in' : 'out', rating: r.roomRating });
    else if (r.optedIn != null) out.set(r.profileId, { state: r.optedIn ? 'in' : 'out', rating: r.principleRating });
  }
  return out;
}

export function useHostOptIns(eventId: string | undefined, enabled: boolean): ReadonlyMap<string, HostOptIn> {
  const [optIns, setOptIns] = useState<ReadonlyMap<string, HostOptIn>>(new Map());
  useEffect(() => {
    setOptIns(new Map());
    if (!eventId || !enabled) return;
    let cancelled = false;
    // Re-read every 30s: answers change during the evening while this page stays open (Codex
    // review). A failed read keeps what is shown.
    const read = () =>
      getPrepHostView(eventId)
        .then(rows => { if (!cancelled) setOptIns(optInsByProfile(rows)); })
        .catch(() => { /* keep what is shown */ });
    void read();
    const every = setInterval(read, 30_000);
    return () => { cancelled = true; clearInterval(every); };
  }, [eventId, enabled]);
  return optIns;
}

/** The three groups, in the room's order, each keeping the list's own order. */
export function groupByOptIn<T extends { profileId: string }>(people: T[], optIns: ReadonlyMap<string, HostOptIn>) {
  const of = (p: T) => optIns.get(p.profileId)?.state ?? 'undecided';
  return [
    { key: 'in' as const, title: t`Opted in`, people: people.filter(p => of(p) === 'in') },
    { key: 'out' as const, title: t`Opted out`, people: people.filter(p => of(p) === 'out') },
    { key: 'undecided' as const, title: t`Undecided`, people: people.filter(p => of(p) === 'undecided') },
  ];
}
