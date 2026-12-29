/** Data and the verdict rule for the /meeting-types prototype. Sources and caveats: see MeetingTypes.tsx. */

import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export type DimensionKey = "fuzzy" | "late" | "damage" | "undo" | "split";
/** 1 low … 5 high; null = not set yet (nothing is pre-set). */
export type Level = 1 | 2 | 3 | 4 | 5;
export type Levels = Record<DimensionKey, Level | null>;
export const LEVELS: readonly Level[] = [1, 2, 3, 4, 5];

/**
 * The five dimensions of high stakes, each on a scale (features/p1727, the five-bar card of demo film 4.7).
 * Every one reads the same way: further right is higher stakes.
 * [FOUNDER DECISION: the hint under each name.]
 */
export const DIMENSIONS: ReadonlyArray<{ key: DimensionKey; name: string; hint: string }> = copyOf(() => ([
  { key: "fuzzy", name: t`Fuzzy intent`, hint: t`Hard to say exactly what is meant` },
  { key: "late", name: t`Delayed feedback`, hint: t`You would find out late that it went wrong` },
  { key: "damage", name: t`Serious damage`, hint: t`Getting it wrong would hurt badly` },
  { key: "undo", name: t`Irreversible`, hint: t`Hard to undo once decided` },
  { key: "split", name: t`Explanatory divergence`, hint: t`Each side would explain the result its own way` },
]));

export const NO_LEVELS: Levels = { fuzzy: null, late: null, damage: null, undo: null, split: null };
export const isComplete = (levels: Levels) => DIMENSIONS.every((d) => levels[d.key] !== null);

/**
 * Kinds of high-stakes meeting from docs/high-stakes-examples.md. Picking one only names the meeting. The keys are stored
 * by event registrations (src/app/data/meeting-question-model.ts); the words follow the language.
 */
export const MEETING_LABELS = copyOf(() => ({
  kickoff: t`Project kickoff`,
  pre_mortem: t`Pre-mortem`,
  sprint_planning: t`Sprint planning or backlog refinement`,
  retrospective: t`Sprint retrospective`,
  hiring: t`Hiring decision`,
  onboarding: t`Onboarding a new employee`,
  rollout: t`Rollout kickoff (AI rollout, reorganisation)`,
  post_mortem: t`Post-mortem`,
  review: t`Quarterly or yearly review`,
  firing: t`Firing meeting`,
  all_hands: t`All-hands meeting`,
  feedback: t`Feedback meeting`,
  conflict: t`Conflict resolution meeting`,
  major_contract: t`Signing a major contract`,
  new_shares: t`Issuing new shares`,
  articles: t`Amending the articles of association`,
  sale_or_merger: t`Sale of the company or a merger`,
  major_debt: t`Taking on major debt`,
  budget: t`Approving the annual budget or plan`,
  director: t`Appointing or removing a director or the CEO`,
  dividends: t`Paying dividends`,
  related_party: t`Related-party transaction`,
  winding_up: t`Winding up the company`,
}));
export type MeetingKey = keyof typeof MEETING_LABELS;
export const MEETING_GROUPS: ReadonlyArray<{ group: string; keys: readonly MeetingKey[] }> = copyOf((): ReadonlyArray<{ group: string; keys: readonly MeetingKey[] }> => ([
  { group: t`Meetings`, keys: ["kickoff", "pre_mortem", "sprint_planning", "retrospective", "hiring", "onboarding", "rollout", "post_mortem", "review", "firing", "all_hands", "feedback", "conflict", "major_contract"] },
  { group: t`Shareholder and board decisions`, keys: ["new_shares", "articles", "sale_or_merger", "major_debt", "budget", "director", "dividends", "related_party", "winding_up"] },
]));

/** The list on this page: a registration form has its own way to name another meeting. */
export const MEETINGS: ReadonlyArray<{ group: string; keys: readonly (MeetingKey | "another")[] }> = copyOf(() => [...MEETING_GROUPS, { group: t`Other`, keys: ["another" as const] }]);

/** The choice, as a code: the words of two meetings may be the same in another language. '' is none yet. */
export type MeetingChoice = MeetingKey | "another" | "";
export const meetingWords = (choice: MeetingChoice): string => (choice === "" ? "" : choice === "another" ? t`Another meeting` : MEETING_LABELS[choice]);

/** A level that counts as high. */
const HIGH = 4;
export const highOf = (levels: Levels) => DIMENSIONS.filter((d) => (levels[d.key] ?? 0) >= HIGH);

export type Verdict = "high" | "some" | "low";

/**
 * [FOUNDER DECISION: the threshold is open in p1727; this rule is an agent placeholder.]
 * High stakes: serious damage is high and at least one other dimension is too. Some: any one is high.
 */
export function verdictOf(levels: Levels): Verdict {
  const high = highOf(levels);
  if (high.length === 0) return "low";
  return high.some((d) => d.key === "damage") && high.length >= 2 ? "high" : "some";
}

/** "a, b and c". */
export const list = (names: string[]) => {
  const last = names.at(-1);
  if (names.length < 2 || !last) return names.join("");
  const before = names.slice(0, -1).join(", ");
  return t`${before} and ${last}`;
};

/** [FOUNDER DECISION: all wording.] */
export function verdictCopy(levels: Levels): { title: string; body: string } {
  const names = list(highOf(levels).map((d) => d.name.toLowerCase()));
  switch (verdictOf(levels)) {
    case "high":
      return { title: t`High stakes`, body: t`High on ${names}. Check that everyone understood the same thing before it is decided.` };
    case "some":
      // Says why it is not "high", so two cards with three high bars each never look inconsistent.
      return {
        title: t`Some stakes`,
        body: levels.damage !== null && levels.damage >= HIGH ? t`Serious damage is high, nothing else is. A short check may be worth it.` : t`High on ${names}, but serious damage is not. A short check may be worth it.`,
      };
    case "low":
      return { title: t`Low stakes`, body: t`Nothing is high. A gap in understanding here would likely show up early and cost little.` };
  }
}
