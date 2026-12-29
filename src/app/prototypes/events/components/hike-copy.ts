/**
 * @file hike-copy.ts
 * @description P1675: hike strings shared with the confirmation email (constants only). The edge-function twin is
 * supabase/functions/_shared/hike-copy.ts; src/tests/p1675-hike-copy-parity.test.ts keeps the shared constants identical.
 * Client-only form strings may be added below the shared block.
 */

import { copyOf, follow } from '@/i18n/copy';
import { plural, t } from '@lingui/core/macro';
export let HIKE_WHATSAPP_FREE_SEATS_LINE = follow(() => t`Post your free seats in the hike's WhatsApp group, so people can ride with you.`, (words) => { HIKE_WHATSAPP_FREE_SEATS_LINE = words; });

export let HIKE_OFFLINE_MAPS_LINE = follow(() => t`Before the hike, on wifi: install AllTrails and open the route from the event page, and save the area offline in Mapy.com as a backup. Bring a charged phone, and a power bank if you have one.`, (words) => { HIKE_OFFLINE_MAPS_LINE = words; });

export let HIKE_ROLE_LEAD = follow(() => t`You set the pace at the front and wait at every junction until the sweep catches up. If someone wants to go faster, let them go; just ask them to have the route on their phone.`, (words) => { HIKE_ROLE_LEAD = words; });

export let HIKE_ROLE_SWEEP = follow(() => t`You walk behind the last person, so nobody is left alone at the back. Let someone stay behind alone only if they clearly have water, the map on their phone, and know the way back. If you're not sure, stay with them or walk them back to the group at an easy pace.`, (words) => { HIKE_ROLE_SWEEP = words; });

export let HIKE_ROLE_WELCOMER = follow(() => t`You greet people as they arrive at the meeting point, so nobody stands around lost.`, (words) => { HIKE_ROLE_WELCOMER = words; });

// UAT round 1 (founder, R2 and R4): the ride line, the role labels and the heading suffix ("Sweep: what you'll do").
export let HIKE_NEED_RIDE_LINE = follow(() => t`After you register, you'll get the hike's WhatsApp group. Rides are arranged there.`, (words) => { HIKE_NEED_RIDE_LINE = words; });

export let HIKE_ROLE_HEADING_SUFFIX = follow(() => t`: what you'll do`, (words) => { HIKE_ROLE_HEADING_SUFFIX = words; });

export let HIKE_ROLE_LABEL_LEAD = follow(() => t`Lead`, (words) => { HIKE_ROLE_LABEL_LEAD = words; });

export let HIKE_ROLE_LABEL_SWEEP = follow(() => t`Sweep`, (words) => { HIKE_ROLE_LABEL_SWEEP = words; });

export let HIKE_ROLE_LABEL_WELCOMER = follow(() => t`Welcomer`, (words) => { HIKE_ROLE_LABEL_WELCOMER = words; });

export let HIKE_ROLE_LABEL_TRANSPORT_LEAD = follow(() => t`Transport lead`, (words) => { HIKE_ROLE_LABEL_TRANSPORT_LEAD = words; });

// P1811, builder's wording (founder decision pending): the transport lead's line on a hike whose rides are arranged in the event chat. The two ride lines are RIDE_FORM_* in rides/ride-offer.ts.
export let HIKE_CHAT_ROLE_TRANSPORT_LEAD = follow(() => t`You help people who need a ride get there together. In the event chat, say you're the transport lead and ask who wants a seat. Agree a price with a driver (ask whether waiting all day or coming back at the end is cheaper), post the pickup point, time and price in the chat, and collect the money for both ways before anyone gets in.`, (words) => { HIKE_CHAT_ROLE_TRANSPORT_LEAD = words; });

// UAT round 1 R7, builder's wording (no founder text was given for the link's label): the line above the group chat link.
export let HIKE_GROUP_CHAT_LINE = follow(() => t`Join the hike's WhatsApp group:`, (words) => { HIKE_GROUP_CHAT_LINE = words; });

export let HIKE_ROLE_TRANSPORT_LEAD = follow(() => t`You help people who need a ride get there together. In the hike's WhatsApp group, say you're the transport lead and ask who wants a seat. Agree a price with a driver (ask whether waiting all day or coming back at the end is cheaper), post the pickup point, time and price in the group, and collect the money for both ways before anyone gets in. Slava sends you driver numbers if you need them.`, (words) => { HIKE_ROLE_TRANSPORT_LEAD = words; });

// ─── Client-only: the registration form (P1675, sections 1 to 3b). Spec text verbatim; lines marked PROPOSED are not in the spec. ───

/** P1900: the video above it says why (it replaced the 2026-12-03 text). This stays for people who do not play it. Founder approved the wording 2026-12-22. */
export let HIKE_LEAD_LINE = follow(() => t`Before the hike, everyone does a short introduction. You don't have to agree with it or use it.`, (words) => { HIKE_LEAD_LINE = words; });
/** Founder approved 2026-12-22 (was "When will you do it?"). */
export let HIKE_LEAD_QUESTION = follow(() => t`When will you do the introduction?`, (words) => { HIKE_LEAD_QUESTION = words; });
export const hikeNowOption = (minutes: string): string => t`I have ${minutes} minutes, I'll do it now`;
export let HIKE_LATER_OPTION = follow(() => t`I'll do it later, remind me by email`, (words) => { HIKE_LATER_OPTION = words; });
/** R19 (founder approved the wording 2026-11-19): the third answer. */
export let HIKE_EVENT_OPTION = follow(() => t`At the meeting point. I'll come 15 minutes early.`, (words) => { HIKE_EVENT_OPTION = words; });

export let HIKE_TRANSPORT_QUESTION = follow(() => t`How are you coming?`, (words) => { HIKE_TRANSPORT_QUESTION = words; });
export const HIKE_TRANSPORT_OPTIONS = copyOf(() => ([
  { value: 'car', label: t`Car` },
  { value: 'motorbike', label: t`Motorbike` },
  { value: 'bike_or_foot', label: t`Bicycle or on foot` },
  { value: 'need_ride', label: t`I need a ride` },
] as const));
/** PROPOSED: the spec names the free-seats answer but not its question. */
export let HIKE_FREE_SEATS_QUESTION = follow(() => t`How many free seats do you have?`, (words) => { HIKE_FREE_SEATS_QUESTION = words; });

/** Founder 2026-12-03 (replaces R3/R16): No is the default (stored as no help role); the roles show only after Yes. */
export let HIKE_HELP_QUESTION = follow(() => t`Do you want to consider volunteering?`, (words) => { HIKE_HELP_QUESTION = words; });
/** Screen-reader names only. The visible question is Yes/No, so it cannot name the roles or the Other box. */
export let HIKE_ROLES_LABEL = follow(() => t`How you would like to help`, (words) => { HIKE_ROLES_LABEL = words; });
export let HIKE_HELP_OTHER_LABEL = follow(() => t`Say how you would like to help`, (words) => { HIKE_HELP_OTHER_LABEL = words; });
export let HIKE_HELP_LINE = follow(() => t`This is a social, non-commercial hike: nobody is paid, so a few of us help run it.`, (words) => { HIKE_HELP_LINE = words; });
export let HIKE_VOLUNTEER_NO = follow(() => t`No`, (words) => { HIKE_VOLUNTEER_NO = words; });
export let HIKE_VOLUNTEER_YES = follow(() => t`Yes`, (words) => { HIKE_VOLUNTEER_YES = words; });
export const HIKE_HELP_OPTIONS = copyOf(() => ([
  { value: 'lead', label: HIKE_ROLE_LABEL_LEAD },
  { value: 'sweep', label: HIKE_ROLE_LABEL_SWEEP },
  { value: 'welcomer', label: HIKE_ROLE_LABEL_WELCOMER },
  { value: 'transport_lead', label: HIKE_ROLE_LABEL_TRANSPORT_LEAD },
  { value: 'other', label: t`Other` },
] as const));
/** R4: the heading above a chosen role's text, e.g. "Sweep: what you'll do". */
export const hikeRoleHeading = (label: string): string => t`${label}: what you'll do`;

/** R18: the host's one "before the seat" choice on Edit event (hikes only), labels in the order of the preset values. */
export let HIKE_REGISTRATION_HEADING = follow(() => t`Before the seat`, (words) => { HIKE_REGISTRATION_HEADING = words; });
export const HIKE_REGISTRATION_OPTIONS = copyOf(() => ([
  { value: 'optional', label: t`Introduction optional: one tap` },
  { value: 'when', label: t`Introduction required: ask when only` },
  { value: 'when_transport', label: t`Introduction required: ask when and how they're coming` },
  { value: 'all', label: t`Introduction required: ask all questions` },
] as const));
export let HIKE_HELP_OTHER_PLACEHOLDER = follow(() => t`For example: dog food for the trail dogs, sweets to share, a bag to collect rubbish on the way`, (words) => { HIKE_HELP_OTHER_PLACEHOLDER = words; });

export let HIKE_PRIVACY_LINE = follow(() => t`Only you and the host see these answers.`, (words) => { HIKE_PRIVACY_LINE = words; });

/** R19 (builder's wording, founder decision pending): shown when the server refused "later" inside 24 hours; now and the meeting point stay offered. */
export let HIKE_NOW_ONLY_NOTICE = follow(() => t`The hike is less than 24 hours away, so the reminder email cannot reach you in time. Do it now or at the meeting point.`, (words) => { HIKE_NOW_ONLY_NOTICE = words; });
/** PROPOSED: the lines a try with answers missing marks, one per question. */
export const HIKE_MISSING = copyOf(() => ({
  when: t`Choose when you will do it.`,
  transport: t`Choose how you are coming.`,
  seats: t`Say how many free seats you have, from 0 to 20.`,
  help: t`Choose how you would like to help.`,
  other: t`Say how you would like to help, in a few words.`,
} as const));
export let HIKE_CLOSED_UNFINISHED = follow(() => t`You're not registered yet.`, (words) => { HIKE_CLOSED_UNFINISHED = words; });

// ─── Client-only: the plan page and confirmation line of a hike that asks the questions (P1675 R13, R14) ───

/** R13: the plan page's title on a hike that asks the questions. */
export let HIKE_PLAN_TITLE = follow(() => t`Your short introduction`, (words) => { HIKE_PLAN_TITLE = words; });
/** R13: the line under it, brand-new person ("About 15 minutes.", the number is the recipe's statedMinutes). */
export const hikePlanLineNew = (stated: number): string => t`About ${stated} minutes.`;
/** R13: the line under it, anyone else (N is the R10 number). */
export const hikePlanLineReturning = (n: number): string => t`About ${n} minutes left: you've done part of it before.`;
/** R14: the confirmation page's line, before the event's start minus 24 hours (the reminder is still to come) and after it. */
export let HIKE_REQUIRED_REMINDER = follow(() => t`Required for this hike. We'll remind you by email.`, (words) => { HIKE_REQUIRED_REMINDER = words; });
export let HIKE_REQUIRED = follow(() => t`Required for this hike.`, (words) => { HIKE_REQUIRED = words; });
/** R19 R14 line for a person who chose the meeting point (builder's wording, founder decision pending). */
export let HIKE_REQUIRED_AT_EVENT = follow(() => t`Required for this hike. You'll do it at the meeting point.`, (words) => { HIKE_REQUIRED_AT_EVENT = words; });
/** R14: the 24-hour reminder's lead time. */
export const HIKE_REMINDER_LEAD_MS = 24 * 3600 * 1000;

// ─── Client-only: the host's answers line and the room's count line (P1675, sections 3b and 6) ───

/** Founder wording (2026-11-17): the count-only line under the room roster. */
export const hikeNotHereLine = (n: number): string => t`and ${n} registered, not here yet`;

/** PROPOSED (founder decision): the host's one-line summary of a registrant's answers. */
export const HIKE_HOST_WHEN = copyOf(() => ({ now: t`Now`, later: t`Later`, event: t`At the meeting point` } as const));
/** PROPOSED (founder decision): the host line's short form of "I need a ride". */
export let HIKE_HOST_NEEDS_RIDE = follow(() => t`Needs a ride`, (words) => { HIKE_HOST_NEEDS_RIDE = words; });
/** PROPOSED (founder decision): seats in the host line. */
export const hikeHostSeats = (n: number): string => plural(n, { one: '# free seat', other: '# free seats' });
/** PROPOSED (founder decision): prefix of the Other text in the host line. */
export let HIKE_HOST_OTHER_PREFIX = follow(() => t`Other: `, (words) => { HIKE_HOST_OTHER_PREFIX = words; });
/** R6: an answer that is not stored, or a question the event does not ask. */
export const HIKE_HOST_DASH = '—';
/** R6/R16: help NULL ("No" to volunteering) on an event that asks the help question. */
export let HIKE_HOST_PARTICIPANT = follow(() => t`Participant`, (words) => { HIKE_HOST_PARTICIPANT = words; });
/** UAT round 3 R17: the host's roles count line, "Roles: 1 Lead · 2 Welcomers · 12 Participants". "Other" never pluralizes. */
export let HIKE_ROLES_PREFIX = follow(() => t`Roles: `, (words) => { HIKE_ROLES_PREFIX = words; });
export const HIKE_ROLES_SEPARATOR = ' · ';
export const HIKE_ROLE_PLURALS = copyOf(() => ({
  lead: t`Leads`,
  sweep: t`Sweeps`,
  welcomer: t`Welcomers`,
  transport_lead: t`Transport leads`,
  other: t`Other`,
  participant: t`Participants`,
} as const));
