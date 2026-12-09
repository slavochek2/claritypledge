/**
 * @file meeting-draft.ts
 * @description P1819: a signed-out person's meeting answers, kept in this browser while they sign up, so that coming back
 * signed in registers them without asking again. Same key, expiry and per-event binding as the other drafts
 * (registration-draft.ts), stored with kind 'meeting' so neither of the other readers takes or removes it.
 */
import { draftKey, DRAFT_TTL_MS } from './registration-draft';
import { HOSTING_FREQUENCIES, isLinkedinProfileUrl, MAX_MEETING_KINDS, MEETING_KIND_KEYS, type MeetingAnswers } from './meeting-question-model';

export function saveMeetingDraft(slug: string, answers: MeetingAnswers, now = Date.now()): boolean {
  try {
    localStorage.setItem(draftKey(slug), JSON.stringify({ slug, kind: 'meeting', intent: 'register', answers, savedAt: now }));
    return true;
  } catch {
    return false;
  }
}

function validAnswers(a: unknown): a is MeetingAnswers {
  const o = a as Partial<MeetingAnswers> | null;
  if (!o || typeof o !== 'object') return false;
  const kinds = Array.isArray(o.kinds) ? o.kinds : null;
  return (o.linkedin === null || (typeof o.linkedin === 'string' && isLinkedinProfileUrl(o.linkedin)))
    && HOSTING_FREQUENCIES.some((f) => f.value === o.frequency)
    && !!kinds && kinds.length >= 1 && kinds.length <= MAX_MEETING_KINDS && new Set(kinds).size === kinds.length
    && kinds.every((k) => typeof k === 'string' && MEETING_KIND_KEYS.includes(k));
}

/** The meeting draft for this event, or null (none, expired, unreadable, another event's, or another kind's). An unusable one is removed. */
export function readMeetingDraft(slug: string, now = Date.now()): MeetingAnswers | null {
  try {
    const raw = localStorage.getItem(draftKey(slug));
    if (!raw) return null;
    const v = JSON.parse(raw) as { kind?: unknown; slug?: unknown; savedAt?: unknown; answers?: unknown } | null;
    if (v?.kind !== 'meeting') return null; // another kind's draft is not ours to remove
    if (v.slug !== slug || typeof v.savedAt !== 'number' || now - v.savedAt > DRAFT_TTL_MS || now < v.savedAt || !validAnswers(v.answers)) {
      localStorage.removeItem(draftKey(slug));
      return null;
    }
    return v.answers;
  } catch {
    return null;
  }
}
