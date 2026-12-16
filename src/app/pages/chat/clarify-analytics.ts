/**
 * @file clarify-analytics.ts
 * @description P1632 section 7: the Clarify events. Counts, halves and states only: never a text, a name or a file name.
 */
import { analytics } from '@/lib/mixpanel';
import type { ClarifyThreadMode } from '@/app/data/clarify-story-types';

export type ClarifyPlace =
  | 'message' | 'chat' | 'recording' | 'new_point' | 'feed' | 'profile' | 'doc' | 'point_card' | 'story_card' | 'point_page' | 'story_page' | 'file';

type Half = 'point' | 'story';
type Found = 'point' | 'story' | 'both' | 'neither' | 'not_read';

const foundOf = (f?: { point: boolean; story: boolean }): Found => (!f ? 'not_read' : f.point && f.story ? 'both' : f.point ? 'point' : f.story ? 'story' : 'neither');

/** Where each press's draft came from, until its run answers with what it found. */
const places = new Map<string, ClarifyPlace>();
export const notePress = (draftId: string, place: ClarifyPlace): void => { places.set(draftId, place); };
/** The run of a press ended: counted once. A draft that is not a press counts nothing. */
export function trackPressEnded(draftId: string, found?: { point: boolean; story: boolean }): void {
  const place = places.get(draftId);
  if (!place) return;
  places.delete(draftId);
  analytics.track('clarify_press', { place, found: foundOf(found) });
}
/** A story button or New point: nothing is read at the press. */
export const trackPress = (place: ClarifyPlace): void => analytics.track('clarify_press', { place, found: 'not_read' });

/** Once per draft and event in this browser, so a reload or a second view counts nothing. */
const SEEN_KEY = 'clarify-seen';
function once(id: string): boolean {
  try {
    const seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[];
    if (seen.includes(id)) return false;
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, id].slice(-500)));
    return true;
  } catch {
    return true; // storage is blocked: counting twice beats not counting
  }
}
export function trackOnce(id: string, event: 'clarify_draft_shown' | 'clarify_question_shown' | 'clarify_ticks_shown' | 'clarify_stopped', props: Record<string, string | number | boolean>): void {
  if (once(`${event}:${id}`)) analytics.track(event, props);
}
export const trackDraftDeleted = (half: Half): void => analytics.track('clarify_draft_deleted', { half });
export const trackDraftPublished = (p: { half: Half; visibility: string; linked: boolean; order: 'first' | 'second' }): void => analytics.track('clarify_draft_published', p);
/** The thread is showing a question: what is typed (or a guess tapped) is its answer. */
export const ANSWER_MODES: ReadonlySet<ClarifyThreadMode> = new Set(['ask_reason', 'ask_takeaway', 'story_new', 'story_first', 'point_new', 'ticks']);
/** `guess`: the answer was a tapped Mirror guess (decision 29), not typed. */
export const trackQuestionAnswered = (question: string, guess = false): void =>
  analytics.track('clarify_question_answered', guess ? { question, guess: true } : { question });
export const trackTicked = (count: number): void => analytics.track('clarify_lines_ticked', { count });
export const trackWriteMyself = (startKind: string): void => analytics.track('clarify_write_myself', { start: startKind });

const FILE_TYPES = ['pdf', 'md', 'markdown', 'txt', 'docx', 'pptx', 'png', 'jpg', 'jpeg', 'webp', 'csv', 'json'];
export function trackFileUploaded(file: File): void {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mb = file.size / (1024 * 1024);
  analytics.track('clarify_file_uploaded', { type: FILE_TYPES.includes(ext) ? ext : 'other', size: mb < 0.1 ? 'under_100kb' : mb < 1 ? 'under_1mb' : 'under_8mb' });
}
export const trackFileFailed = (code: string): void => analytics.track('clarify_stopped', { kind: 'file', code });
/** The shipped story events, marked as drafted by the Mirror. */
export function trackStoryCreated(p: { storyId: string; text: string; visibility: string; linked: boolean; pointId?: string | null }): void {
  analytics.track('story_created', {
    story_id: p.storyId, has_points: p.linked, points_count: p.linked ? 1 : 0, linked_point_id: (p.linked && p.pointId) || undefined,
    word_count: p.text.split(/\s+/).filter(Boolean).length, visibility: p.visibility, has_image: false, mirror_drafted: true,
  });
  analytics.track('story_saved', { story_id: p.storyId, char_count: p.text.length, visibility: p.visibility, mirror_drafted: true });
}
