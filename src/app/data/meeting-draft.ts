/**
 * @file meeting-draft.ts
 * @description P1819: a signed-out person's meeting answers, kept in this browser while they sign up, so that coming back
 * signed in registers them without asking again. Same key, expiry and per-event binding as the other drafts
 * (registration-draft.ts), stored with kind 'meeting' so neither of the other readers takes or removes it.
 */
import { draftKey, DRAFT_TTL_MS } from './registration-draft';
import { HIGH_STAKES_FREQUENCIES, isLinkedinProfileUrl, meetingsFit, type MeetingAnswers } from './meeting-question-model';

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
  const texts = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
  // P1858: a draft from the earlier form (another question, no `own`) is not valid; the person answers the new form.
  return (o.linkedin === null || (typeof o.linkedin === 'string' && isLinkedinProfileUrl(o.linkedin)))
    && HIGH_STAKES_FREQUENCIES.some((f) => f.value === o.frequency)
    && texts(o.kinds) && texts(o.own) && meetingsFit(o.frequency as MeetingAnswers['frequency'], o.kinds, o.own);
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
