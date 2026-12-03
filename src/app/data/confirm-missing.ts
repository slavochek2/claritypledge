/**
 * One confirming read for a "not found" view: is the thing really absent from the database?
 * `true` only when the database answers that it does not exist. Any error, throw or offline
 * answer is `false`, because a failed request must never tell a search engine to drop a page.
 * The page's own read cannot tell the two apart (it reports "not found" for both), so this
 * uses the reads that report errors.
 */
import { supabase } from '@/lib/supabase';
import { getProfileBySlugResult, getProfileResult } from './api';
import { eventsService } from './events-service';

export type MissingKind = 'event' | 'profile' | 'point' | 'story';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// The slug shapes resolvePointSlug and resolveStorySlug accept; anything else cannot resolve.
const POINT_SLUG = /^(st\d+)(-a)?$/;
const STORY_SLUG = /^st\d+$/;

async function eventIsMissing(slug: string): Promise<boolean> {
  return (await eventsService.getEventBySlug(slug, { attendees: false, throwOnError: true })) === null;
}

async function profileIsMissing(id: string): Promise<boolean> {
  const bySlug = await getProfileBySlugResult(id, { withRelations: false });
  if (bySlug.success || bySlug.error !== 'not_found') return false;
  if (!UUID.test(id)) return true;
  const byId = await getProfileResult(id);
  return !byId.success && byId.error === 'not_found';
}

async function pointIsMissing(id: string): Promise<boolean> {
  if (UUID.test(id)) {
    // versions: all — an id lookup, not a list of current points
    const { data, error } = await supabase.from('points').select('id').eq('id', id).maybeSingle();
    return !error && !data;
  }
  const match = id.match(POINT_SLUG);
  if (!match) return true;
  const { data, error } = await supabase
    // versions: all — resolves one statement and checks for any version below
    .from('points')
    .select('id, system_tags')
    .contains('system_tags', [match[1]]);
  if (error || !data) return false;
  const isAnti = !!match[2];
  return !data.some((p: { system_tags: string[] }) => p.system_tags.includes('misunderstanding') === isAnti);
}

async function storyIsMissing(id: string): Promise<boolean> {
  if (UUID.test(id)) {
    const { data, error } = await supabase.from('stories').select('id').eq('id', id).maybeSingle();
    return !error && !data;
  }
  const match = id.match(STORY_SLUG);
  if (!match) return true;
  const { data, error } = await supabase.from('stories').select('id').contains('system_tags', [match[0]]);
  return !error && !!data && data.length === 0;
}

const CHECKS: Record<MissingKind, (id: string) => Promise<boolean>> = {
  event: eventIsMissing,
  profile: profileIsMissing,
  point: pointIsMissing,
  story: storyIsMissing,
};

export async function confirmMissing(kind: MissingKind, id: string): Promise<boolean> {
  try {
    return await CHECKS[kind](id);
  } catch {
    return false;
  }
}
