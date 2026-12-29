// /founder's co-founder-pair FAQ set — unrelated to and untouched by P1087. PROGRAM_FAQS
// is shared with old-landing-2.tsx (the still-live /founder page); P1087 must not touch
// /founder (Non-Goals), so its content stays exactly as it was pre-P1087.
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const PROGRAM_FAQS = copyOf(() => ([
  { q: t`Do we need to be in conflict first?`, a: t`No. The best time is before the first real fight — when you can still choose clarity over self-protection.` },
  { q: t`Can one of us do this alone?`, a: t`No — the founding cohort is for pairs. Both co-founders take part and you enroll together; the whole method is about verifying that the two of you actually understand each other, which only works with both in the room.` },
  { q: t`How is this different from therapy?`, a: t`Therapy explores feelings. The program teaches you a protocol. By the end, you can surface contradictions and close gaps yourselves — that's the point.` },
  { q: t`What happens after the program?`, a: t`You keep the process. The Partner Agreement isn't a one-time document — it's a practice. When a new decision comes up, you already know how to check whether you actually agree.` },
  { q: t`What if it surfaces something we can't fix?`, a: t`Then you find out now, with two sessions invested, instead of two years and a cap table. Most gaps are bridgeable. The ones that aren't — you needed to know.` },
]));

// /program's Clarity Champions membership FAQ set (P1087). Deliberately a SEPARATE
// constant from PROGRAM_FAQS — that one is shared with /founder, which sells a different,
// still-live offer.
export const CHAMPIONS_FAQS = copyOf(() => ([
  { q: t`What happens if fewer than 3 people sign up for a batch?`, a: t`Your batch rolls to the next start, 45 days later. You're not charged until your batch actually runs.` },
  { q: t`Can I cancel anytime?`, a: t`Yes. Month-to-month, no minimum term. Cancel before the next billing date and you're not charged again.` },
  { q: t`What does 'open-ended' mean?`, a: t`No fixed end date. After your batch's first three months, you move into the standing practice community and stay as long as you keep paying, no re-enrollment.` },
  { q: t`What if the first two sessions aren't for me?`, a: t`Full refund of month one. No questions.` },
  { q: t`How is this different from the free platform?`, a: t`The platform is the tool, always free. The membership is the room: a live batch, a facilitator, and eventually the standing community.` },
]));

export const KEY_HIRE_FAQS = copyOf(() => ([
  { q: t`What's in it for you?`, a: t`I'm researching this problem space, so I learn from every one of these conversations. And you get the other side of that: good questions from someone who's heard how a lot of founders run into the same thing, plus a real exchange of ideas. Being asked the right questions is worth something on its own. It sharpens how you understand your own problem, even if we never work together.` },
  { q: t`My hire is fine. We talk every week, I do 1:1s.`, a: t`Weekly 1:1s are usually where this hides, not where it shows up. The question isn't how often you talk, it's when your hire last told you that you were wrong about something that mattered, and what happened after. If you can't name that moment, that isn't proof of a problem, but it's the thing worth looking at.` },
  { q: t`How is this different from just asking them?`, a: t`Ask them. Most founders get some version of 'yeah, all good,' and that's not because the person is dishonest. You control their salary, their scope, and whether they're here next year, so telling you you're wrong is a risk with no upside for them. That's also why asking harder backfires: more pressure from your side of the table gets you more agreement, not more truth.` },
  { q: t`Shouldn't my hire be in the room?`, a: t`No, and that's deliberate. The session isn't about them, it's about how you create alignment: what you believe caused the misalignments you've already had, what you tried, what you never tried. Putting them in the room turns it into mediation and asks them to be candid in front of the person who signs their payroll, which is the exact problem we're looking at.` },
  { q: t`Isn't this just coaching? Or therapy?`, a: t`No. Coaching works on you over months, and therapy works on why you are the way you are. This is one live conversation about one mechanism: how understanding gets built between you and this person, and where it quietly doesn't. No program, no homework.` },
]));
