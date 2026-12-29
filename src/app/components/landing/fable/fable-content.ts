/**
 * Copy and citations of the fable layout (P1665, P1667), the one home of the /builders and
 * /change-managers page copy since those pages adopted it (P1671). The reasons and the norm path
 * still mirror the shared sections other use-case pages render (why-nobody-verifies.tsx,
 * team-norm-section.tsx); src/tests/p1667-landing-fable.test.tsx checks they have not drifted.
 */
import { copyOf } from "@/i18n/copy";
import { t } from "@lingui/core/macro";
import { NEUTRAL_HIERARCHY_TEXT, NEUTRAL_MAINTAIN_TEXT } from "@/app/components/landing/landing-reason-copy";

/** The content column every section of these pages shares. */
export const SHELL = "container mx-auto max-w-6xl";

export type Reference = { n: number; label: string; url: string };
export type Reason = { title: string; text: string; refs: number[] };

export const REFERENCES: Reference[] = copyOf(() => ([
  { n: 1, label: t`CB Insights — The Top Reasons Startups Fail (no market need: the #1 reason, cited in 35% of post-mortems)`, url: "https://www.cbinsights.com/research/startup-failure-reasons-top/" },
  { n: 2, label: t`Axios HQ — Internal Communications Statistics`, url: "https://www.axioshq.com/insights/internal-communications-statistics" },
  { n: 3, label: t`Radical Candor — The Trust Gap: State of the Workplace Insights (2026)`, url: "https://www.radicalcandor.com/trust-gap" },
  { n: 4, label: t`Newton (1990) — The Rocky Road from Actions to Intentions (Stanford dissertation; the tapper–listener study)`, url: "https://gwern.net/doc/psychology/cognitive-bias/illusion-of-depth/1990-newton.pdf" },
  { n: 5, label: t`Camerer, Loewenstein & Weber (1989) — The Curse of Knowledge in Economic Settings, Journal of Political Economy`, url: "https://doi.org/10.1086/261651" },
  { n: 6, label: t`Schegloff, Jefferson & Sacks (1977) — The Preference for Self-Correction in the Organization of Repair in Conversation, Language`, url: "https://doi.org/10.2307/413107" },
  { n: 7, label: t`Kendrick (2015) — The Intersection of Turn-Taking and Repair: The Timing of Other-Initiations of Repair, Frontiers in Psychology`, url: "https://doi.org/10.3389/fpsyg.2015.00250" },
]));

export const ASSUMED_STATS = copyOf(() => ([
  { value: 8, denom: 10, label: t`leaders believe they're clear`, ref: 2 },
  { value: 5, denom: 10, label: t`employees don't agree their leaders are clear`, ref: 2 },
  { value: 6, denom: 10, label: t`employees are afraid to speak up at work`, ref: 3 },
]));

export const REASONS_NOBODY_CHECKS: Reason[] = copyOf(() => ([
  { title: t`Illusion of transparency`, text: t`We think our meaning is far more obvious than it is. Tap a song's rhythm: tappers expect 50% of listeners to name it; 2.5% do.`, refs: [4] },
  { title: t`Curse of knowledge`, text: t`Once you know something, you can't un-know it — which makes it hard to feel what the other person is missing.`, refs: [5] },
  { title: t`The social norm`, text: t`Conversation is built to let people fix their own meaning — stepping in to check what someone understood is a marked move. So we delay it, soften it, or skip it.`, refs: [6, 7] },
]));

/** /change-managers: only the citations that page uses, numbered in its reading order. */
export const CHANGE_REFERENCES: Reference[] = copyOf(() => ([
  { n: 1, label: t`IBM Global Business Services (2008), Making Change Work (survey of 1,532 change practitioners)`, url: "https://www.ibm.com/downloads/cas/ZGOKYPNL" },
  { n: 2, label: t`Newton (1990), The Rocky Road from Actions to Intentions (Stanford dissertation; the tapper–listener study)`, url: "https://gwern.net/doc/psychology/cognitive-bias/illusion-of-depth/1990-newton.pdf" },
  { n: 3, label: t`Camerer, Loewenstein & Weber (1989), The Curse of Knowledge in Economic Settings, Journal of Political Economy`, url: "https://doi.org/10.1086/261651" },
]));

/** The three reasons as the shared WhyNobodyVerifiesSection words them; hierarchy carries no citation. */
export const CHANGE_REASONS: Reason[] = copyOf(() => ([
  { title: t`Hierarchy`, text: NEUTRAL_HIERARCHY_TEXT, refs: [] },
  { title: t`Illusion of transparency`, text: t`We think our meaning is obvious. People tapping a song expect half of listeners to name it; 2.5% do.`, refs: [2] },
  { title: t`Curse of knowledge`, text: t`Once you know something, it is hard to feel what the other person is missing.`, refs: [3] },
]));

/** The five-step path of the shared TeamNormSection. `blue`: which of the five people have picked it up. */
export const NORM_PATH: { title: string; text: string; strip: { blue: number[]; questions?: number[]; plus?: boolean } }[] = copyOf(() => ([
  { title: t`See the cost`, text: t`Where gaps cost the most.`, strip: { blue: [], questions: [1, 3] } },
  { title: t`Find champions`, text: t`People who naturally reveal gaps.`, strip: { blue: [1] } },
  { title: t`Spread`, text: t`In important meetings, with a simple structure.`, strip: { blue: [1, 2, 3] } },
  { title: t`Norm`, text: t`Verifying before important decisions is expected.`, strip: { blue: [0, 1, 2, 3, 4] } },
  { title: t`Maintain`, text: NEUTRAL_MAINTAIN_TEXT, strip: { blue: [0, 1, 2, 3, 4], plus: true } },
]));


/**
 * The hero example: one sentence everyone said yes to, and what each person understood by it.
 * `diverged`: shipped their own reading of the sentence. `stalled`: understood something else and
 * did not change. `changed`: understood what was meant.
 * `picture`: what that person had in mind, as a name. It is derived from `did`, and the graphic
 * draws each name as a shape, so two people with the same picture get the same shape.
 * Invented. The graphic shows none of these words; screen readers get all of them.
 * [FOUNDER DECISION: the example sentences, names, outcomes and pictures are drafted placeholders]
 */
type AgreedOutcome = "diverged" | "stalled" | "changed";
export type AgreedPicture = "steps" | "guide" | "options" | "screen" | "words" | "pen" | "once" | "wait" | "mail" | "report"
  | "phone" | "doctor" | "patient" | "notes" | "groups" | "talk" | "online" | "short" | "open"
  | "story" | "guess" | "kind" | "dropped" | "even" | "weighted";
export type AgreedExample = {
  when: string;
  said: string;
  agreed: string;
  later: string;
  people: { name: string; did: string; outcome: AgreedOutcome; picture: AgreedPicture }[];
  punchline: string;
};

export const AGREED_BUILDERS: AgreedExample = copyOf(() => ({
  when: t`Monday · planning`,
  said: t`Let's make onboarding simpler.`,
  agreed: t`5 of 5 agreed`,
  later: t`By Friday · what “simpler” meant`,
  people: [
    // Two opposing pairs, each a fair reading of "simpler": fewer steps against more guidance,
    // fewer options against everything in one place. The fifth reads it as plainer language.
    { name: t`Maya`, did: t`shipped fewer steps`, outcome: "diverged", picture: "steps" },
    { name: t`Jon`, did: t`shipped more guidance`, outcome: "diverged", picture: "guide" },
    { name: t`Priya`, did: t`shipped fewer options`, outcome: "diverged", picture: "options" },
    { name: t`Sam`, did: t`shipped everything on one screen`, outcome: "diverged", picture: "screen" },
    { name: t`Leo`, did: t`shipped plainer wording`, outcome: "diverged", picture: "words" },
  ],
  // Says outright what the five figures do not: everyone delivered, and no two delivered the same thing.
  punchline: t`One sentence. Five meanings. All five shipped.`,
}));

export const AGREED_CHANGE: AgreedExample = copyOf(() => ({
  when: t`Monday · team meeting`,
  said: t`From Monday we all use the AI assistant for weekly reports.`,
  agreed: t`5 of 5 said yes`,
  later: t`Three weeks later`,
  people: [
    { name: t`Marco`, did: t`still writes reports the old way`, outcome: "stalled", picture: "pen" },
    { name: t`Lena`, did: t`tried it once, then stopped`, outcome: "stalled", picture: "once" },
    { name: t`Tom`, did: t`is still waiting for a walkthrough`, outcome: "stalled", picture: "wait" },
    { name: t`Ana`, did: t`uses it for emails, not reports`, outcome: "stalled", picture: "mail" },
    { name: t`Kim`, did: t`uses it for every report`, outcome: "changed", picture: "report" },
  ],
  punchline: t`Five said yes. One changed.`,
}));

/** The /hospitals and /communities examples (P1674): screen-reader only, as on /builders. */
export const AGREED_HOSPITALS: AgreedExample = copyOf(() => ({
  when: t`Morning hand-over`,
  said: t`Keep the family in the loop.`,
  agreed: t`5 of 5 nodded`,
  later: t`By evening · what “in the loop” meant`,
  people: [
    { name: t`Anna`, did: t`phoned the daughter`, outcome: "diverged", picture: "phone" },
    { name: t`Ben`, did: t`waited for the family to ask`, outcome: "diverged", picture: "wait" },
    { name: t`Clara`, did: t`left it for the doctor's round`, outcome: "diverged", picture: "doctor" },
    { name: t`David`, did: t`told the patient, not the family`, outcome: "diverged", picture: "patient" },
    { name: t`Eva`, did: t`wrote it in the notes`, outcome: "diverged", picture: "notes" },
  ],
  punchline: t`One hand-over. Five meanings.`,
}));

export const AGREED_COMMUNITIES: AgreedExample = copyOf(() => ({
  when: t`Last meetup · announcements`,
  said: t`Next month we're changing the meetup format.`,
  agreed: t`5 of 5 said “sounds good”`,
  later: t`At the next meetup · what the new format meant`,
  people: [
    { name: t`Ravi`, did: t`came ready for small groups`, outcome: "diverged", picture: "groups" },
    { name: t`Jo`, did: t`prepared a short talk`, outcome: "diverged", picture: "talk" },
    { name: t`Ines`, did: t`expected it to be online`, outcome: "diverged", picture: "online" },
    { name: t`Ken`, did: t`planned for a shorter evening`, outcome: "diverged", picture: "short" },
    { name: t`Lea`, did: t`came for open discussion`, outcome: "diverged", picture: "open" },
  ],
  punchline: t`Five said “sounds good”. Five different meetups.`,
}));

/**
 * The /hiring, /coach and /founder examples (P1674): two people, since these pages tell a
 * two-person story. Each sentence is the page's own chat line; the screen-reader text agrees with it.
 * Screen-reader only, like the others.
 * [FOUNDER DECISION: drafted placeholders]
 */
export const AGREED_HIRING: AgreedExample = copyOf(() => ({
  when: t`Katie's first week`,
  said: t`We're not going after enterprise.`,
  agreed: t`2 of 2 agreed`,
  later: t`Six months later · what the sentence meant`,
  people: [
    { name: t`Founder`, did: t`had a long story behind it`, outcome: "diverged", picture: "story" },
    { name: t`Katie, the new Head of Sales,`, did: t`built on her own guess`, outcome: "diverged", picture: "guess" },
  ],
  punchline: t`One sentence. Two meanings.`,
}));

export const AGREED_COACH: AgreedExample = copyOf(() => ({
  when: t`The refund message`,
  said: t`I'll process your refund today.`,
  agreed: t`2 of 2 said yes`,
  later: t`After the refund · what it meant`,
  people: [
    { name: t`Coach`, did: t`kept quiet that 1-on-1 would fix it`, outcome: "diverged", picture: "kind" },
    { name: t`Client`, did: t`heard that no one tried to keep them`, outcome: "diverged", picture: "dropped" },
  ],
  punchline: t`One sentence. Two meanings.`,
}));

export const AGREED_FOUNDER: AgreedExample = copyOf(() => ({
  when: t`The equity chat`,
  said: t`Let's just lock 50/50 and sort who does what as we go.`,
  agreed: t`2 of 2 said yes`,
  later: t`18 months later · what 50/50 meant`,
  people: [
    { name: t`Co-founder`, did: t`meant an even split`, outcome: "diverged", picture: "even" },
    { name: t`You`, did: t`assumed 60/40, for the full-time one`, outcome: "diverged", picture: "weighted" },
  ],
  punchline: t`One sentence. Two meanings.`,
}));
