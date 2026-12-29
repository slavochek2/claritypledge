/**
 * @file meeting-question-model.ts
 * @description P1819, redesigned by P1858: the three questions an event can ask before the seat (how often the person leads
 * high-stakes meetings, which ones, LinkedIn when the profile has none), and the event's film and meeting-kinds settings.
 * The meeting-kind KEYS must equal the server's allowlist (`_meeting_kind_keys()` in
 * supabase/migrations/20261209155145_p1819_event_meeting_questions.sql; p1819-meeting-questions.test.ts compares them).
 * The keys and labels come from the /meeting-types catalogue (src/app/tree/meeting-types/model.ts), so the two never drift.
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { MEETING_GROUPS, MEETING_LABELS } from '@/app/tree/meeting-types/model';

/** P1858: the form's answers to "How often do you lead high-stakes meetings?" (founder, 2026-12-16). */
export type HighStakesFrequency = 'hs_daily' | 'hs_weekly' | 'hs_monthly' | 'hs_few_yearly' | 'hs_never';
export const HIGH_STAKES_FREQUENCIES: ReadonlyArray<{ value: HighStakesFrequency; label: string }> = copyOf(() => ([
  { value: 'hs_daily', label: t`Daily` },
  { value: 'hs_weekly', label: t`Weekly` },
  { value: 'hs_monthly', label: t`Monthly` },
  { value: 'hs_few_yearly', label: t`A few times a year` },
  { value: 'hs_never', label: t`Never` },
]));

/** P1819's answers about ALL meetings. No longer asked; kept so the host can still read the registrations that have them. */
export type HostingFrequency = 'daily' | 'several_weekly' | 'weekly' | 'monthly_or_less';
export const HOSTING_FREQUENCIES: ReadonlyArray<{ value: HostingFrequency; label: string }> = copyOf(() => ([
  { value: 'daily', label: t`Daily` },
  { value: 'several_weekly', label: t`Several times a week` },
  { value: 'weekly', label: t`Weekly` },
  { value: 'monthly_or_less', label: t`A few times a month or less` },
]));

export interface MeetingKind { key: string; label: string }
export interface MeetingKindGroup { group: string; kinds: readonly MeetingKind[] }

/** The catalogue's groups with a key per kind; "Another meeting" is not offered (it names nothing). */
export const MEETING_KIND_GROUPS: readonly MeetingKindGroup[] = copyOf(() =>
  MEETING_GROUPS.map((g) => ({ group: g.group, kinds: g.keys.map((key) => ({ key, label: MEETING_LABELS[key] })) })));

export const MEETING_KINDS: readonly MeetingKind[] = copyOf(() => MEETING_KIND_GROUPS.flatMap((g) => g.kinds));
/** P1858: offered by the form only; /meeting-types and the event page's examples do not list them. */
const STRATEGY: MeetingKind = copyOf(() => ({ key: 'strategy', label: t`Strategy or priorities` }));
const PARTNERSHIP: MeetingKind = copyOf(() => ({ key: 'partnership', label: t`Partnership` }));
// i18n-ignore: keys only
export const MEETING_KIND_KEYS: readonly string[] = [...MEETING_GROUPS.flatMap((g) => g.keys), 'strategy', 'partnership'];
export const meetingKindLabel = (key: string): string => [...MEETING_KINDS, STRATEGY, PARTNERSHIP].find((k) => k.key === key)?.label ?? key;

/** P1858: what the form offers, in short words (founder, 2026-12-16, round 3). Anything else is "Add your own". */
export const FORM_MEETING_KINDS: readonly MeetingKind[] = copyOf(() => ([
  { key: 'hiring', label: t`Hiring` },
  { key: 'firing', label: t`Firing` },
  { key: 'kickoff', label: t`Project kickoff` },
  { key: 'feedback', label: t`Feedback` },
  { key: 'conflict', label: t`Conflict` },
  { key: 'budget', label: t`Budget` },
  STRATEGY,
  PARTNERSHIP,
  { key: 'major_contract', label: t`Major contract` },
]));
/** A meeting in the words the person tapped (the catalogue's longer name for one the form does not offer). */
export const formMeetingLabel = (key: string): string => FORM_MEETING_KINDS.find((k) => k.key === key)?.label ?? meetingKindLabel(key);
/** The server's limits (`_own_meetings_valid`). */
export const MAX_OWN_MEETINGS = 5;
export const MAX_OWN_MEETING_LENGTH = 60;

/** What was typed, as it is stored: no line breaks or control characters, single spaces, at most 60 characters; empty when it has no letter or digit. */
export const cleanOwnMeeting = (text: string): string =>
  !/[\p{L}\p{N}]/u.test(text) ? '' : [...text.replace(/[\p{Cc}\s]+/gu, ' ').trim()].slice(0, MAX_OWN_MEETING_LENGTH).join('').trim();

/**
 * The answers after adding what was typed. The name of an offered meeting ticks that one; one already there, an empty text and
 * a sixth own meeting change nothing.
 */
export function addOwnMeeting(a: { kinds: string[]; own: string[] }, text: string): { kinds: string[]; own: string[] } {
  const name = cleanOwnMeeting(text);
  if (!name) return a;
  const same = (s: string) => s.toLowerCase() === name.toLowerCase();
  const listed = FORM_MEETING_KINDS.find((k) => same(k.label));
  if (listed) return a.kinds.includes(listed.key) ? a : { ...a, kinds: [...a.kinds, listed.key] };
  if (a.own.some(same) || a.own.length >= MAX_OWN_MEETINGS) return a;
  return { ...a, own: [...a.own, name] };
}

export const hostingFrequencyLabel = (v: string): string =>
  [...HIGH_STAKES_FREQUENCIES, ...HOSTING_FREQUENCIES].find((f) => f.value === v)?.label ?? v;

/**
 * What a person typed, as a LinkedIn profile URL the server accepts (https, linkedin.com/in/<handle>), or null when it is
 * not one. Accepts the forms people paste: no scheme, http, www or a country subdomain, a query string or a fragment.
 */
export function normalizeLinkedinUrl(text: string): string | null {
  let t = text.trim();
  if (!t) return null;
  if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
  let u: URL;
  try { u = new URL(t); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (!/^([a-z]{2,3}\.)?linkedin\.com$/.test(host)) return null;
  // A link shared from the LinkedIn app can end in a language segment (/in/jane-doe/en); the profile is the handle.
  const m = /^\/in\/([A-Za-z0-9%_-]{2,100})(?:\/[A-Za-z]{2})?\/?$/.exec(u.pathname);
  if (!m) return null;
  const out = `https://${host}/in/${m[1]}`;
  return out.length <= 200 ? out : null;
}

/** The server's own check (`_is_linkedin_profile_url`), for a URL that is already normalised. */
export const isLinkedinProfileUrl = (url: string): boolean =>
  url.length <= 200 && /^https:\/\/([a-z]{2,3}\.)?linkedin\.com\/in\/[a-z0-9%_-]{2,100}\/?$/i.test(url);

export interface MeetingAnswers {
  /** Null when the profile already has one (the question is not asked). */
  linkedin: string | null;
  frequency: HighStakesFrequency;
  /** Catalogue keys; empty when the frequency is "never". */
  kinds: string[];
  /** P1858: meetings in the person's own words. */
  own: string[];
}

export type MeetingQuestionKey = 'linkedin' | 'frequency' | 'kinds';

/** Do these meetings go with this frequency, as the server judges it: none on "never", else at least one, all valid? */
export function meetingsFit(frequency: HighStakesFrequency, kinds: readonly string[], own: readonly string[]): boolean {
  if (frequency === 'hs_never') return kinds.length + own.length === 0;
  return kinds.length + own.length >= 1
    && new Set(kinds).size === kinds.length && kinds.every((k) => MEETING_KIND_KEYS.includes(k))
    && own.length <= MAX_OWN_MEETINGS && new Set(own.map((m) => m.toLowerCase())).size === own.length
    && own.every((m) => m !== '' && cleanOwnMeeting(m) === m);
}

/** Which questions are not answered validly, in the form's order. */
export function meetingMissingKeys(
  a: { linkedinText: string; frequency: HighStakesFrequency | null; kinds: readonly string[]; own: readonly string[] },
  asksLinkedin: boolean,
): MeetingQuestionKey[] {
  const out: MeetingQuestionKey[] = [];
  if (!a.frequency) out.push('frequency');
  // Unanswered frequency: the meetings are judged as for any frequency but "never".
  if (a.frequency !== 'hs_never' && !meetingsFit(a.frequency ?? 'hs_weekly', a.kinds, a.own)) out.push('kinds');
  if (asksLinkedin && normalizeLinkedinUrl(a.linkedinText) === null) out.push('linkedin');
  return out;
}

/** P1819: which film an event shows. A key, never a URL. Anything else reads as none. */
export type DemoFilmChoice = 'short' | 'full';
export function demoFilmOf(raw: unknown): DemoFilmChoice | null {
  return raw === 'short' || raw === 'full' ? raw : null;
}
