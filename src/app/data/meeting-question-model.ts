/**
 * @file meeting-question-model.ts
 * @description P1819: the three questions an event can ask before the seat (LinkedIn when the profile has none, how often the
 * person hosts meetings, up to three high-stakes meeting kinds they lead), and the event's film and meeting-kinds settings.
 * The meeting-kind KEYS must equal the server's allowlist (`_meeting_kind_keys()` in
 * supabase/migrations/20261209155145_p1819_event_meeting_questions.sql; p1819-meeting-questions.test.ts compares them).
 * The labels come from the /meeting-types catalogue (src/app/tree/meeting-types/model.ts), so the two never drift.
 */
import { MEETINGS } from '@/app/tree/meeting-types/model';

export type HostingFrequency = 'daily' | 'several_weekly' | 'weekly' | 'monthly_or_less';

/** The founder's four answers, 2026-12-09 ("a few times" given a unit: proposed). */
export const HOSTING_FREQUENCIES: ReadonlyArray<{ value: HostingFrequency; label: string }> = [
  { value: 'daily', label: 'Daily' },
  { value: 'several_weekly', label: 'Several times a week' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly_or_less', label: 'A few times a month or less' },
];

/** Catalogue label → stable key, in catalogue order. Adding a kind to /meeting-types needs a key here and on the server. */
const KEY_OF: Record<string, string> = {
  'Project kickoff': 'kickoff',
  'Pre-mortem': 'pre_mortem',
  'Sprint planning or backlog refinement': 'sprint_planning',
  'Sprint retrospective': 'retrospective',
  'Hiring decision': 'hiring',
  'Onboarding a new employee': 'onboarding',
  'Rollout kickoff (AI rollout, reorganisation)': 'rollout',
  'Post-mortem': 'post_mortem',
  'Quarterly or yearly review': 'review',
  'Firing meeting': 'firing',
  'All-hands meeting': 'all_hands',
  'Feedback meeting': 'feedback',
  'Conflict resolution meeting': 'conflict',
  'Signing a major contract': 'major_contract',
  'Issuing new shares': 'new_shares',
  'Amending the articles of association': 'articles',
  'Sale of the company or a merger': 'sale_or_merger',
  'Taking on major debt': 'major_debt',
  'Approving the annual budget or plan': 'budget',
  'Appointing or removing a director or the CEO': 'director',
  'Paying dividends': 'dividends',
  'Related-party transaction': 'related_party',
  'Winding up the company': 'winding_up',
};

export interface MeetingKind { key: string; label: string }
export interface MeetingKindGroup { group: string; kinds: readonly MeetingKind[] }

/** The catalogue's groups with a key per kind; "Another meeting" is not offered (it names nothing). */
export const MEETING_KIND_GROUPS: readonly MeetingKindGroup[] = MEETINGS
  .map((g) => ({ group: g.group, kinds: g.items.filter((i) => KEY_OF[i]).map((i) => ({ key: KEY_OF[i], label: i })) }))
  .filter((g) => g.kinds.length > 0);

export const MEETING_KINDS: readonly MeetingKind[] = MEETING_KIND_GROUPS.flatMap((g) => g.kinds);
export const MEETING_KIND_KEYS: readonly string[] = MEETING_KINDS.map((k) => k.key);
export const MAX_MEETING_KINDS = 3;

export const meetingKindLabel = (key: string): string => MEETING_KINDS.find((k) => k.key === key)?.label ?? key;
export const hostingFrequencyLabel = (v: string): string => HOSTING_FREQUENCIES.find((f) => f.value === v)?.label ?? v;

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
  frequency: HostingFrequency;
  kinds: string[];
}

export type MeetingQuestionKey = 'linkedin' | 'frequency' | 'kinds';

/** Which questions are not answered validly, in the form's order. */
export function meetingMissingKeys(
  a: { linkedinText: string; frequency: HostingFrequency | null; kinds: readonly string[] },
  asksLinkedin: boolean,
): MeetingQuestionKey[] {
  const out: MeetingQuestionKey[] = [];
  if (asksLinkedin && normalizeLinkedinUrl(a.linkedinText) === null) out.push('linkedin');
  if (!a.frequency) out.push('frequency');
  const distinct = new Set(a.kinds);
  if (distinct.size < 1 || distinct.size > MAX_MEETING_KINDS || distinct.size !== a.kinds.length
      || a.kinds.some((k) => !MEETING_KIND_KEYS.includes(k))) out.push('kinds');
  return out;
}

/** P1819: which film an event shows. A key, never a URL. Anything else reads as none. */
export type DemoFilmChoice = 'short' | 'full';
export function demoFilmOf(raw: unknown): DemoFilmChoice | null {
  return raw === 'short' || raw === 'full' ? raw : null;
}
