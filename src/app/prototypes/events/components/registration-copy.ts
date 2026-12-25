/**
 * @file registration-copy.ts
 * @description P1529 D24: the words of the sales mastermind's registration form, as the founder gave them (2026-11-05). One
 * place, so the form, its tests and the waiting-list variants cannot drift. No dashes.
 */
import type { CanvasTiming } from '@/app/types/event-fields';
import type { JoinChoice, PhoneKind, PrepChoice } from '@/app/data/registration-answer-model';

export const FORM_TITLE = 'Register';
/** Under every button that takes a place (founder, 2026-12-03). Public list: decisions.md 2026-10-14 (P1226). */
export const NAME_SHOWN_LINE = 'Your name will show on the event page.';
export const FORM_LINE = 'Places are limited. If your plans change, please cancel so someone else can come.';

export const JOIN_QUESTION = 'In which role would you like to participate?';
export const JOIN_OPTIONS: { value: JoinChoice; label: string }[] = [
  { value: 'improve', label: 'I want to stress-test my riskiest business assumptions with peers' },
  { value: 'help', label: 'I want to help others succeed, as an observer or mentor' },
];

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
  if (timing === 'at_event') return `When will you do the ${PREP_MINUTES}-minute preparation?`;
  return join === 'improve'
    ? `When will you invest ${OWNER_PREP_MINUTES} minutes to prepare and create your Clarity Canvas?`
    : `When will you invest ${OBSERVER_PREP_MINUTES} minutes to prepare?`;
}
/** `doors` is formatted from the event (never typed), only read when the canvas is before the event. Stored values stay home / event. */
export function prepOptions(_join: JoinChoice, doors: string, timing: CanvasTiming = 'at_event', laterOffered = true): { value: PrepChoice; label: string }[] {
  // R20: with the canvas at the event the answers are now / later / at the event; "later" is hidden by the 24-hour rule.
  if (timing === 'at_event') {
    return [
      { value: 'now', label: PREP_NOW_OPTION },
      ...(laterOffered ? [{ value: 'later' as const, label: PREP_LATER_OPTION }] : []),
      { value: 'event', label: `I'll come ${PREP_MINUTES} minutes early and do it there` },
    ];
  }
  return [
    { value: 'home', label: 'At home, before the event' },
    { value: 'event', label: `I'll come earlier, at ${doors}, and prepare there` },
  ];
}

/** R20: the first two answers reuse the hike's labels (builder's choice, founder decision pending). */
export const PREP_NOW_OPTION = "I have 15 minutes, I'll do it now";
export const PREP_LATER_OPTION = "I'll do it later, remind me by email";

export const PHONE_QUESTION = 'What phone input do you have?';
export const PHONES: { value: PhoneKind; label: string }[] = [
  { value: 'lightning', label: 'iPhone' },
  { value: 'usbc', label: 'USB-C' },
  { value: 'other', label: 'Other' },
];
export const BRING_OWN_MIC = 'Please bring a headset or microphone that fits your phone.';

export const HOPE_QUESTION = 'How do you expect to gain the most value from the event? (optional)';

/** What is missing on submit, one line each, in the order the form asks. */
export const MISSING = {
  join: 'Choose how you want to join.',
  prep: 'Choose when you will prepare.',
  recording: 'Tick the box about table conversations to register.',
  phone: 'Choose what phone input you have.',
} as const;

// Logged out: the same form ends in Continue, and sign-in comes next.
export const CONTINUE_LABEL = 'Continue';
/** The shortest line, below Continue (founder, UAT round 1). [FOUNDER DECISION: the spec asks for the shortest line, not its words.] */
export const SIGN_IN_LINE = 'Next, sign in to confirm your place';
export const CLOSED_UNFINISHED = "You're not registered yet.";

// The waiting list: the same form; only what names the outcome changes. [FOUNDER DECISION: confirm these variants.]
export const WAITLIST_TITLE = 'Join the waiting list';
export const WAITLIST_BUTTON = 'Join the waiting list';
export const WAITLIST_SIGN_IN_LINE = 'Next, sign in to join the waiting list';
export const WAITLIST_CLOSED_UNFINISHED = "You're not on the waiting list yet.";
// [FOUNDER DECISION: copy] P1927 decision 1 (the first in line gets a freed place) replaced P1529's "If a place opens and the
// host adds you, you'll get an email." This is the proposed draft, shown at UAT for the founder to change.
export const WAITLIST_JOINED = "You're on the waiting list. If a place opens, the next person in line gets it, and we'll email you if it's you.";
// [FOUNDER DECISION: copy] P1927: the way to change the answers given while listed. Proposed draft.
export const WAITLIST_CHANGE_ANSWERS = 'Change my answers';
// [FOUNDER DECISION: copy] P1927: the same form reopened by someone already on the list saves their answers (their place in
// line is kept). Proposed draft.
export const WAITLIST_SAVE_ANSWERS = 'Save my answers';
export const WAITLIST_LEAVE = 'Leave the waiting list';

/** P1927: a questions form's title and button, in one place for the three forms (mastermind, meeting, hike). */
export function questionsFormWords(o: { waitlist: boolean; listed: boolean; busy: boolean; signedIn: boolean; registerTitle: string }) {
  if (o.waitlist && o.listed) {
    return { title: WAITLIST_CHANGE_ANSWERS, button: !o.signedIn ? CONTINUE_LABEL : o.busy ? 'Saving...' : WAITLIST_SAVE_ANSWERS };
  }
  const button = !o.signedIn ? CONTINUE_LABEL : o.busy ? (o.waitlist ? 'Joining...' : 'Registering...') : o.waitlist ? WAITLIST_BUTTON : o.registerTitle;
  return { title: o.waitlist ? WAITLIST_TITLE : o.registerTitle, button };
}
export const JUST_FILLED = 'This event just filled up.';

/** P1700: the host removed this person; moved here from EventDetail (P1927) so the close page says the same. */
export const REMOVED_NOTICE = 'The host cancelled your registration for this event.';
