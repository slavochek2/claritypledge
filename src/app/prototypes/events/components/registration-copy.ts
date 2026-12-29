/**
 * @file registration-copy.ts
 * @description P1529 D24: the words of the sales mastermind's registration form, as the founder gave them (2026-11-05). One
 * place, so the form, its tests and the waiting-list variants cannot drift. No dashes.
 */
import { copyOf, follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import type { CanvasTiming } from '@/app/types/event-fields';
import type { JoinChoice, PhoneKind, PrepChoice } from '@/app/data/registration-answer-model';

export let FORM_TITLE = follow(() => t`Register`, (words) => { FORM_TITLE = words; });
/** Under every button that takes a place (founder, 2026-12-03). Public list: decisions.md 2026-10-14 (P1226). */
export let NAME_SHOWN_LINE = follow(() => t`Your name will show on the event page.`, (words) => { NAME_SHOWN_LINE = words; });
export let FORM_LINE = follow(() => t`Places are limited. If your plans change, please cancel so someone else can come.`, (words) => { FORM_LINE = words; });

export let JOIN_QUESTION = follow(() => t`In which role would you like to participate?`, (words) => { JOIN_QUESTION = words; });
export const JOIN_OPTIONS: { value: JoinChoice; label: string }[] = copyOf(() => ([
  { value: 'improve', label: t`I want to stress-test my riskiest business assumptions with peers` },
  { value: 'help', label: t`I want to help others succeed, as an observer or mentor` },
]));

/** Minutes of preparation by role (founder confirmed 25 and 10, 2026-11-09). Preparation's time line reads these too. */
export const OWNER_PREP_MINUTES = 25;
export const OBSERVER_PREP_MINUTES = 10;

/** The preparation is the communication part for every role, about 15 minutes (founder, 2026-11-12, E3). */
export const PREP_MINUTES = 15;
/**
 * The second question asks WHEN. With the canvas at the event (E3, approved 2026-11-12) it is the same for every role: the
 * 15-minute communication preparation. With the canvas before the event, the earlier words stay, because they include making the
 * canvas. [FOUNDER DECISION: the observer wording of the earlier question is the owner's with 10 minutes, adapted by the builder.]
 */
export function prepQuestion(join: JoinChoice, timing: CanvasTiming = 'at_event'): string {
  if (timing === 'at_event') return t`When will you do the ${PREP_MINUTES}-minute preparation?`;
  return join === 'improve'
    ? t`When will you invest ${OWNER_PREP_MINUTES} minutes to prepare and create your Clarity Canvas?`
    : t`When will you invest ${OBSERVER_PREP_MINUTES} minutes to prepare?`;
}
/** `doors` is formatted from the event (never typed), only read when the canvas is before the event. Stored values stay home / event. */
export function prepOptions(_join: JoinChoice, doors: string, timing: CanvasTiming = 'at_event', laterOffered = true): { value: PrepChoice; label: string }[] {
  // R20: with the canvas at the event the answers are now / later / at the event; "later" is hidden by the 24-hour rule.
  if (timing === 'at_event') {
    return [
      { value: 'now', label: PREP_NOW_OPTION },
      ...(laterOffered ? [{ value: 'later' as const, label: PREP_LATER_OPTION }] : []),
      { value: 'event', label: t`I'll come ${PREP_MINUTES} minutes early and do it there` },
    ];
  }
  return [
    { value: 'home', label: t`At home, before the event` },
    { value: 'event', label: t`I'll come earlier, at ${doors}, and prepare there` },
  ];
}

/** R20: the first two answers reuse the hike's labels (builder's choice, founder decision pending). */
export let PREP_NOW_OPTION = follow(() => t`I have 15 minutes, I'll do it now`, (words) => { PREP_NOW_OPTION = words; });
export let PREP_LATER_OPTION = follow(() => t`I'll do it later, remind me by email`, (words) => { PREP_LATER_OPTION = words; });

export let PHONE_QUESTION = follow(() => t`What phone input do you have?`, (words) => { PHONE_QUESTION = words; });
export const PHONES: { value: PhoneKind; label: string }[] = copyOf(() => ([
  { value: 'lightning', label: 'iPhone' },
  { value: 'usbc', label: 'USB-C' },
  { value: 'other', label: t`Other` },
]));
export let BRING_OWN_MIC = follow(() => t`Please bring a headset or microphone that fits your phone.`, (words) => { BRING_OWN_MIC = words; });

export let HOPE_QUESTION = follow(() => t`How do you expect to gain the most value from the event? (optional)`, (words) => { HOPE_QUESTION = words; });

/** What is missing on submit, one line each, in the order the form asks. */
export const MISSING = copyOf(() => ({
  join: t`Choose how you want to join.`,
  prep: t`Choose when you will prepare.`,
  recording: t`Tick the box about table conversations to register.`,
  phone: t`Choose what phone input you have.`,
} as const));

// Logged out: the same form ends in Continue, and sign-in comes next.
export let CONTINUE_LABEL = follow(() => t`Continue`, (words) => { CONTINUE_LABEL = words; });
/** The shortest line, below Continue (founder, UAT round 1). [FOUNDER DECISION: the spec asks for the shortest line, not its words.] */
export let SIGN_IN_LINE = follow(() => t`Next, sign in to confirm your place`, (words) => { SIGN_IN_LINE = words; });
export let CLOSED_UNFINISHED = follow(() => t`You're not registered yet.`, (words) => { CLOSED_UNFINISHED = words; });

// The waiting list: the same form; only what names the outcome changes. [FOUNDER DECISION: confirm these variants.]
export let WAITLIST_TITLE = follow(() => t`Join the waiting list`, (words) => { WAITLIST_TITLE = words; });
export let WAITLIST_BUTTON = follow(() => t`Join the waiting list`, (words) => { WAITLIST_BUTTON = words; });
export let WAITLIST_SIGN_IN_LINE = follow(() => t`Next, sign in to join the waiting list`, (words) => { WAITLIST_SIGN_IN_LINE = words; });
export let WAITLIST_CLOSED_UNFINISHED = follow(() => t`You're not on the waiting list yet.`, (words) => { WAITLIST_CLOSED_UNFINISHED = words; });
// [FOUNDER DECISION: copy] P1927 decision 1 (the first in line gets a freed place) replaced P1529's "If a place opens and the
// host adds you, you'll get an email." This is the proposed draft, shown at UAT for the founder to change.
export let WAITLIST_JOINED = follow(() => t`You're on the waiting list. If a place opens, the next person in line gets it, and we'll email you if it's you.`, (words) => { WAITLIST_JOINED = words; });
// [FOUNDER DECISION: copy] P1927: the way to change the answers given while listed. Proposed draft.
export let WAITLIST_CHANGE_ANSWERS = follow(() => t`Change my answers`, (words) => { WAITLIST_CHANGE_ANSWERS = words; });
// [FOUNDER DECISION: copy] P1927: the same form reopened by someone already on the list saves their answers (their place in
// line is kept). Proposed draft.
export let WAITLIST_SAVE_ANSWERS = follow(() => t`Save my answers`, (words) => { WAITLIST_SAVE_ANSWERS = words; });
export let WAITLIST_LEAVE = follow(() => t`Leave the waiting list`, (words) => { WAITLIST_LEAVE = words; });

/** P1927: a questions form's title and button, in one place for the three forms (mastermind, meeting, hike). */
export function questionsFormWords(o: { waitlist: boolean; listed: boolean; busy: boolean; signedIn: boolean; registerTitle: string }) {
  if (o.waitlist && o.listed) {
    return { title: WAITLIST_CHANGE_ANSWERS, button: !o.signedIn ? CONTINUE_LABEL : o.busy ? t`Saving...` : WAITLIST_SAVE_ANSWERS };
  }
  const button = !o.signedIn ? CONTINUE_LABEL : o.busy ? (o.waitlist ? t`Joining...` : t`Registering...`) : o.waitlist ? WAITLIST_BUTTON : o.registerTitle;
  return { title: o.waitlist ? WAITLIST_TITLE : o.registerTitle, button };
}
export let JUST_FILLED = follow(() => t`This event just filled up.`, (words) => { JUST_FILLED = words; });

/** P1700: the host removed this person; moved here from EventDetail (P1927) so the close page says the same. */
export let REMOVED_NOTICE = follow(() => t`The host cancelled your registration for this event.`, (words) => { REMOVED_NOTICE = words; });
