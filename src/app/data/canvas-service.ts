/**
 * @file canvas-service.ts
 * @description P1515: the Clarity Canvas through its checked server functions. Real-only, like
 * organizations-service (the canvas is defined by the database; there is no mock era to keep).
 * Tests mock at the module boundary: `vi.mock('@/app/data/canvas-service')`.
 *
 * ONE READ, FOR EVERYONE: `getCanvas` wraps rpc `get_canvas`. The database decides, on each call,
 * what the caller may see: the owner and people an audience entry admits right now get the canvas's
 * points, stories and positions; everyone else gets nothing (the page shows not-found). The page
 * never reads canvas content through the ordinary point, story or position loaders.
 *
 * CHECKED WRITES: set or withdraw a position, add a story, take one's own added story off, share,
 * unshare. Each calls its rpc and clears the list-return cache after it (success or failure): the
 * page's own 'canvas' Back entry holds positions, stories and the Private/Shared state these change
 * (src/tests/p1364-cache-invalidation-drift-guard derives the writing rpc names from the migrations).
 */

import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { invokeEventEmails } from '@/lib/event-emails';
import { throwDbError } from './db-error-logger';
import { mapPointFromDb, mapPositionFromDb, mapPositionWithUserFromDb } from './points-service-real';
import { mapStoryFromDb } from './stories-service-real';
import { getSharePeople, listAttachableCanvases, type ShareSkipped } from './canvas-share-reads';
import { retryOnDeadlock } from './rsvp-delete';
import { listMyCanvases, listSharedWithMe, listSharedWithEvent, markCanvasRead, getChatArtifact, renameCanvas } from './canvas-artifacts';
import type {
  PointPositionWithUser,
  PointWithUserPosition,
  PositionType,
  StoryWithAuthor,
} from '@/app/types';

const LEVELS: PositionType[] = [
  'strongly_disagree', 'disagree', 'somewhat_disagree', 'unsure', 'somewhat_agree', 'agree', 'strongly_agree',
];

export type CanvasVisibility = 'private' | 'shared';

/** Who may open the canvas besides the owner and the entries: nobody ('restricted') or anyone with the link. */
export type CanvasGeneralAccess = 'restricted' | 'link';

/** The entry that admits the reader: an event, a group, or the owner themself (a person entry; the
 *  name is then the OWNER's: "Shared with you by <owner>"). */
export interface CanvasVia {
  kind: 'event' | 'group' | 'person';
  id: string;
  name: string;
  slug: string | null;
}

/** What `get_canvas` returned, mapped to the app's types. Empty `points` = not found. */
export interface CanvasView {
  points: PointWithUserPosition[];
  /** stories by point: the owner's stories plus stories others added through the canvas */
  stories: Map<string, StoryWithAuthor[]>;
  /** ids of the stories others added through this canvas (removable by their author) */
  addedStoryIds: string[];
  positions: Map<string, PointPositionWithUser[]>;
  /** null for anyone who is not the owner or admitted (no hint that anything exists) */
  visibility: CanvasVisibility | null;
  isOwner: boolean;
  admitted: boolean;
  via: CanvasVia | null;
  /** 'link': open to anyone with the link (a reader with no `via` was admitted by it) */
  generalAccess: CanvasGeneralAccess;
  /** the OWNER of a canvas that has a record (an open link or audience entries), even with no current points */
  canvasExists: boolean;
  /** the version that is open (null: an answer from before versions) */
  version: string | null;
  /** the canvas's versions, newest first (empty: an answer from before versions) */
  versions: CanvasVersion[];
  /** P1536: an admitted caller reads a canvas with no published version ("Nothing published yet"; the owner: "Publish first") */
  publishedNone: boolean;
  /** P1536: the OWNER's open draft (null for everyone else, and when there is none) */
  draft: CanvasOwnerDraft | null;
  /** P1536 W8: the owner's display title for the canvas (null: never renamed; the page falls back to the name's canvasTitle) */
  title?: string | null;
  /** P1536 W8: the canvas row's id, for the OWNER only (what a rename takes); null for everyone else and for a canvas with no record */
  canvasId?: string | null;
}

/**
 * One version of a canvas: its name (the canvas_<name> tag, a key never shown to a person), when it was made (null when
 * unknown), and what to call it: `seq` + `publishedAt` make "v{seq} · {date}", `draft` is the owner's unpublished one.
 */
export interface CanvasVersion {
  name: string;
  createdAt: string | null;
  seq: number | null;
  publishedAt: string | null;
  draft: boolean;
  /** D8: the published version this one was started from (`get_canvas` gives it to every reader; absent for a first version and for a draft). */
  fromSeq?: number;
}

/** The owner's open draft, as `get_canvas` gives it to the owner alone. `questions` is keyed by box tag. */
export interface CanvasOwnerDraft {
  id: string;
  /** the draft's version name (the `?v=` key) */
  version: string;
  questions: Record<string, string>;
  threadRootId: string;
  conversationId: string;
  /** the published version it was started from (null: a first draft) */
  baseSeq: number | null;
  runCount: number;
  /** The draft's revision as the read saw it: Publish passes it back (stale_view when the draft moved on). */
  revision: number;
  /** D6: the boxes (canvas:<box> tags) whose point set differs from the base version's; computed by the read, empty with no base. */
  changedBoxes: string[];
}

/** One entry of the owner's audience panel. */
export interface AudienceEntry {
  kind: 'person' | 'event' | 'group';
  id: string;
  name: string;
  slug: string | null;
  public: boolean;
  /** the owner is still admitted to this entry (false: it admits no one right now) */
  ownerAdmitted: boolean;
  /** P1650: an event entry's date (null for a person or group), so an event no longer offered still shows it */
  datetime?: string | null;
  /** people it admits besides the owner */
  count: number;
  /** named for events and public groups; null for a private group (count only) */
  names: { id: string; name: string; slug: string | null }[] | null;
}

export interface ShareTargets {
  events: { id: string; title: string; slug: string; datetime: string; hosted: boolean }[];
  groups: { id: string; name: string; slug: string; public: boolean }[];
}


/* eslint-disable @typescript-eslint/no-explicit-any -- the rpc returns jsonb: rows are mapped field by field below */
type Json = Record<string, any>;

function mapVersions(access: Json): CanvasVersion[] {
  return ((access.versions ?? []) as Json[]).map(v => ({
    name: String(v.name),
    createdAt: (v.created_at as string | null) ?? null,
    seq: typeof v.seq === 'number' ? v.seq : null,
    publishedAt: (v.published_at as string | null) ?? null,
    draft: v.draft === true,
    fromSeq: typeof v.from_seq === 'number' ? v.from_seq : undefined,
  }));
}

/** W8: the canvas's display title (everyone who reads it), and its row id (the OWNER only, whatever else the answer carried: it is what a rename takes). */
function titleOf(access: Json): { title: string | null; canvasId: string | null } {
  return {
    title: typeof access.title === 'string' ? access.title : null,
    canvasId: access.is_owner && typeof access.canvas_id === 'string' ? access.canvas_id : null,
  };
}

/** The owner-only draft block; anything else (absent, null, malformed) is no draft. */
function mapOwnerDraft(raw: unknown): CanvasOwnerDraft | null {
  const d = raw as Json | null;
  if (!d || typeof d.id !== 'string') return null;
  const questions: Record<string, string> = {};
  for (const [box, q] of Object.entries((d.questions ?? {}) as Json)) if (typeof q === 'string') questions[box] = q;
  return {
    id: d.id,
    version: String(d.version),
    questions,
    threadRootId: String(d.thread_root_id),
    conversationId: String(d.conversation_id),
    baseSeq: typeof d.base_seq === 'number' ? d.base_seq : null,
    runCount: Number(d.run_count ?? 0),
    revision: Number(d.revision ?? 0),
    changedBoxes: Array.isArray(d.changed_boxes) ? d.changed_boxes.filter((b): b is string => typeof b === 'string') : [],
  };
}

function countsOf(positions: PointPositionWithUser[]): Record<PositionType, number> {
  const counts = Object.fromEntries(LEVELS.map(l => [l, 0])) as Record<PositionType, number>;
  for (const p of positions) counts[p.position] += 1;
  return counts;
}

/**
 * The canvas `name` of `ownerId`, as `viewerId` may read it. Throws on any failure: the page shows
 * one error, never a partial grid.
 */
async function getCanvas(ownerId: string, name: string, viewerId?: string, linkToken?: string, version?: string): Promise<CanvasView> {
  // The link token (`?k=` in the address) is what admits someone who is not the owner and not in an entry;
  // a wrong or old one gets the same empty answer as any stranger.
  // A version is sent only when one is chosen: without it the database opens the newest.
  const { data, error } = await supabase.rpc('get_canvas', { p_owner: ownerId, p_name: name, p_link_token: linkToken ?? null, ...(version ? { p_version: version } : {}) });
  if (error || !data) throwDbError('getCanvas', error, 'Could not load this canvas');
  const raw = data as Json;

  const positions = new Map<string, PointPositionWithUser[]>();
  for (const row of (raw.positions ?? []) as Json[]) {
    const mapped = mapPositionWithUserFromDb(row as any);
    positions.set(mapped.pointId, [...(positions.get(mapped.pointId) ?? []), mapped]);
  }

  const points: PointWithUserPosition[] = ((raw.points ?? []) as Json[]).map(row => {
    const point = mapPointFromDb(row as any);
    const list = positions.get(point.id) ?? [];
    const own = viewerId ? list.find(p => p.userId === viewerId) : undefined;
    return {
      ...point,
      positionCounts: countsOf(list),
      totalPositions: list.length,
      userPosition: own ? mapPositionFromDb({
        id: own.id, point_id: own.pointId, user_id: own.userId, position: own.position,
        reasoning: own.reasoning ?? null, created_at: own.createdAt, updated_at: own.updatedAt,
      }) : undefined,
    };
  });

  const stories = new Map<string, StoryWithAuthor[]>();
  const addedStoryIds: string[] = [];
  for (const row of (raw.stories ?? []) as Json[]) {
    const story = mapStoryFromDb(row.story as any);
    stories.set(row.point_id, [...(stories.get(row.point_id) ?? []), story]);
    if (row.added) addedStoryIds.push(story.id);
  }

  const access = (raw.access ?? {}) as Json;
  return {
    points,
    stories,
    addedStoryIds,
    positions,
    visibility: raw.visibility === 'shared' || raw.visibility === 'private' ? raw.visibility : null,
    isOwner: !!access.is_owner,
    admitted: !!access.admitted,
    generalAccess: access.general_access === 'link' ? 'link' : 'restricted',
    canvasExists: !!access.canvas_exists,
    version: typeof access.version === 'string' ? access.version : null,
    versions: mapVersions(access),
    publishedNone: access.published_none === true,
    draft: mapOwnerDraft(access.draft),
    ...titleOf(access),
    via: access.via
      ? { kind: access.via.kind, id: access.via.id, name: access.via.name, slug: access.via.slug ?? null }
      : null,
  };
}

async function setPosition(ownerId: string, name: string, pointId: string, position: PositionType, linkToken?: string): Promise<void> {
  try {
    const { error } = await supabase.rpc('canvas_set_position', {
      p_owner: ownerId, p_name: name, p_point: pointId, p_position: position, p_reasoning: null, p_link_token: linkToken ?? null,
    });
    if (error) throwDbError('canvas.setPosition', error, `Could not save your position: ${error.message}`);
  } finally {
    clearListReturnCache();
  }
}

async function removePosition(ownerId: string, name: string, pointId: string, linkToken?: string): Promise<void> {
  try {
    const { error } = await supabase.rpc('canvas_remove_position', { p_owner: ownerId, p_name: name, p_point: pointId, p_link_token: linkToken ?? null });
    if (error) throwDbError('canvas.removePosition', error, `Could not withdraw your position: ${error.message}`);
  } finally {
    clearListReturnCache();
  }
}

/** Adds a new private story of the caller's to someone else's canvas point; returns its id. */
async function addStory(ownerId: string, name: string, pointId: string, content: string, linkToken?: string): Promise<string> {
  try {
    const { data, error } = await supabase.rpc('canvas_add_story', {
      p_owner: ownerId, p_name: name, p_point: pointId, p_content: content, p_link_token: linkToken ?? null,
    });
    if (error || !data) throwDbError('canvas.addStory', error, `Could not add your story: ${error?.message ?? 'no id'}`);
    return data as string;
  } finally {
    clearListReturnCache();
  }
}

async function removeAddedStory(storyId: string): Promise<void> {
  try {
    const { error } = await supabase.rpc('canvas_remove_added_story', { p_story: storyId });
    if (error) throwDbError('canvas.removeAddedStory', error, `Could not remove your story: ${error.message}`);
  } finally {
    clearListReturnCache();
  }
}

/** The owner's access list (people, events, groups) and the canvas's general access. */
async function getAccess(name: string): Promise<{ entries: AudienceEntry[]; generalAccess: CanvasGeneralAccess; linkToken: string | null }> {
  const { data, error } = await supabase.rpc('get_canvas_audience', { p_name: name });
  if (error || !data) throwDbError('getAudience', error, 'Could not load who this canvas is shared with');
  const entries = (((data as Json).entries ?? []) as Json[]).map(e => ({
    kind: e.kind,
    id: e.id,
    name: e.name,
    slug: e.slug ?? null,
    public: !!e.public,
    ownerAdmitted: !!e.owner_admitted,
    datetime: typeof e.datetime === 'string' ? e.datetime : null,
    count: Number(e.count ?? 0),
    names: Array.isArray(e.names) ? e.names.map((n: Json) => ({ id: n.id, name: n.name, slug: n.slug ?? null })) : null,
  })) as AudienceEntry[];
  const raw = data as Json;
  // The token is the owner's alone (the function returns it to nobody else) and is never logged.
  return { entries, generalAccess: raw.general_access === 'link' ? 'link' : 'restricted', linkToken: typeof raw.link_token === 'string' ? raw.link_token : null };
}

async function getAudience(name: string): Promise<AudienceEntry[]> {
  return (await getAccess(name)).entries;
}

async function getShareTargets(): Promise<ShareTargets> {
  const { data, error } = await supabase.rpc('get_canvas_share_targets');
  if (error || !data) throwDbError('getShareTargets', error, 'Could not load your events and groups');
  const raw = data as Json;
  return { events: raw.events ?? [], groups: raw.groups ?? [] };
}

/** P1650: the share is made either way; `skipped` names who got no chat message (empty on success and on a re-share). */
async function shareCanvas(name: string, kind: 'person' | 'event' | 'group', targetId: string): Promise<{ skipped: ShareSkipped[] }> {
  try {
    const { data, error } = await supabase.rpc('share_canvas', { p_name: name, p_kind: kind, p_target: targetId });
    if (error) throwDbError('canvas.share', error, `Could not share this canvas: ${error.message}`);
    const skipped = (data as Json | null)?.skipped;
    return { skipped: Array.isArray(skipped) ? (skipped as ShareSkipped[]) : [] };
  } finally {
    clearListReturnCache();
  }
}

async function unshareCanvas(name: string, kind: 'person' | 'event' | 'group', targetId: string): Promise<void> {
  try {
    const { error } = await supabase.rpc('unshare_canvas', { p_name: name, p_kind: kind, p_target: targetId });
    if (error) throwDbError('canvas.unshare', error, `Could not stop sharing: ${error.message}`);
  } finally {
    clearListReturnCache();
  }
}

/** Owner only: open the canvas to anyone with the link, or back to the people added. Returns the new state; the
 *  token comes back with it when the link is open (it is the owner's alone, never logged). */
async function setGeneralAccess(name: string, access: CanvasGeneralAccess): Promise<{ generalAccess: CanvasGeneralAccess; linkToken: string | null }> {
  try {
    const { data, error } = await supabase.rpc('set_canvas_general_access', { p_name: name, p_access: access });
    if (error) throwDbError('canvas.setGeneralAccess', error, `Could not change who has access: ${error.message}`);
    const raw = (data ?? {}) as Json;
    return { generalAccess: raw.general_access === 'link' ? 'link' : 'restricted', linkToken: typeof raw.link_token === 'string' ? raw.link_token : null };
  } finally {
    clearListReturnCache();
  }
}

/** Host only: take a person off an event's guest list for good (they cannot register again) and, with it, off everything
 *  shared with the event. The rpc records the removal and deletes the registration; it clears the Back cache after, success
 *  or failure, like every write that changes what a canvas shows. */
async function removeEventAttendee(eventId: string, userId: string): Promise<void> {
  try {
    // P1927: a removal racing the person's own cancellation can deadlock; the aborted side is sent once more.
    const { error } = await retryOnDeadlock(() => supabase.rpc('remove_event_attendee', { p_event: eventId, p_user: userId }));
    if (error) throwDbError('canvas.removeEventAttendee', error, `Could not remove this person: ${error.message}`);
    // P1700: tell the removed person once. Fire-and-forget; a failed email never fails the removal.
    void invokeEventEmails('removed', eventId, userId);
  } finally {
    clearListReturnCache();
  }
}

export type { MyCanvasRow, CanvasSharedWithMe, ChatArtifact, SharedCanvasRef } from './canvas-artifacts';
export type { AttachableCanvas, ShareSkipped } from './canvas-share-reads';

export const canvasService = {
  getCanvas,
  setPosition,
  removePosition,
  addStory,
  removeAddedStory,
  getAudience,
  getAccess,
  setGeneralAccess,
  getShareTargets,
  shareCanvas,
  unshareCanvas,
  removeEventAttendee,
  listSharedWithEvent,
  listMyCanvases,
  renameCanvas,
  listSharedWithMe,
  markCanvasRead,
  getChatArtifact,
  getSharePeople,
  listAttachableCanvases,
};
export type CanvasService = typeof canvasService;
