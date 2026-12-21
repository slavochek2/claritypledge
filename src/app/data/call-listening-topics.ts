/**
 * @file call-listening-topics.ts
 * @description P1725 (2026-12-02 redesign): eligible topic picker queries (same predicate as
 * server `lg_start_round`), topic preview lookup, and pair-only decline reason read.
 */
import { POSITION_VALUES, type PositionType } from '@/app/types';
import { supabase } from '@/lib/supabase';
import { currentVersionsOnly } from '@/app/data/point-versions';
import type { EligibleRoundTopic } from './call-listening-types';

interface TopicQueryChain {
  select: (cols: string) => TopicQueryChain;
  eq: (col: string, val: unknown) => TopicQueryChain;
  is: (col: string, val: null) => TopicQueryChain;
  in: (col: string, vals: readonly unknown[]) => TopicQueryChain;
  order: (col: string, opts: { ascending: boolean }) => TopicQueryChain;
  limit: (n: number) => TopicQueryChain;
  maybeSingle: () => Promise<{ data: unknown; error: { message: string } | null }>;
  then: Promise<{ data: unknown; error: { message: string } | null }>['then'];
}
interface TopicDbClient {
  from: (table: string) => TopicQueryChain;
  rpc: (fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
}
const untypedSupabase = supabase as unknown as TopicDbClient;

const declineReasons = new Map<string, Promise<string | null>>();

/** The words a request was declined with. They never change, so each is read once per page, whoever asks (the notice at the
 *  top and the request's thread); a read that brought nothing is tried again by the next one. */
export function getListeningDeclineReason(roundId: string): Promise<string | null> {
  const known = declineReasons.get(roundId);
  if (known) return known;
  const read = readDeclineReason(roundId).catch(() => null).then((reason) => {
    if (reason === null) declineReasons.delete(roundId);
    return reason;
  });
  declineReasons.set(roundId, read);
  return read;
}

async function readDeclineReason(roundId: string): Promise<string | null> {
  const { data, error } = await untypedSupabase
    .from('call_listening_declines')
    .select('reason')
    .eq('round_id', roundId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { reason?: string | null };
  return typeof row.reason === 'string' ? row.reason : null;
}

/** A point topic; anything but 'public' is treated as private (it then shows as one line, P1772). */
function pointTopic(id: string, statement: string, visibility: string | undefined): EligibleRoundTopic {
  return { kind: 'point', id, label: statement, visibility: visibility === 'public' ? 'public' : 'private' };
}

/** Upper bounds that a real chat or author does not reach; they only keep one read bounded. */
const OWN_STORY_LIMIT = 1000;
const OWN_POINT_LIMIT = 1000;
const CHAT_ATTACHMENT_LIMIT = 500;

type TaggedRow = { tags?: string[] | null; system_tags?: string[] | null };
function rowTags(r: TaggedRow): string[] {
  return [...(r.tags ?? []), ...(r.system_tags ?? [])];
}

type ReadResult = { data: unknown; error: { message: string } | null };
/** D64: a read that throws is a failed read too, never an empty answer. */
const settled = (read: PromiseLike<ReadResult>): Promise<ReadResult> =>
  Promise.resolve(read).then((r) => r, (e: unknown) => ({ data: null, error: { message: String(e) } }));

type PointRow = { id: string; statement: string; visibility?: string } & TaggedRow;

/** P1857 D76: every public point you took a position on, current wording only. A private one has to be shared first. */
const readOwnPoints = (userId: string): Promise<ReadResult> =>
  settled(untypedSupabase
    .from('point_positions')
    .select('point_id, points!inner(id, statement, visibility, tags, system_tags)')
    .eq('user_id', userId)
    .eq('points.visibility', 'public')
    .is('points.superseded_by', null)
    .order('created_at', { ascending: false })
    .limit(OWN_POINT_LIMIT));

/** The points in `data` that `listed` does not hold yet, as topics. */
function ownPointTopics(data: unknown, listed: ReadonlySet<string>): EligibleRoundTopic[] {
  return ((data ?? []) as { points: PointRow | null }[])
    .flatMap(({ points: p }) => (p?.statement && !listed.has(p.id) ? [{ ...pointTopic(p.id, p.statement, p.visibility), tags: rowTags(p), from: 'own' as const }] : []));
}

/**
 * D64: what was found, and whether any of the six reads failed. One failed read never drops what the others found
 * (if the chat's attachments fail, your own stories still list).
 */
export async function listEligibleRoundTopics(
  conversationId: string,
  userId: string,
): Promise<{ topics: EligibleRoundTopic[]; failed: boolean }> {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return { topics: [], failed: false };
  let failed = false;
  const ok = (r: ReadResult) => { if (r.error) failed = true; return r.data; };
  // P1767: your own stories need nothing from the chat, so they are read at the same time.
  // Every public story of yours can be a topic (lg_start_round accepts any), so all of them are listed,
  // not only the newest: the picker's search has to find an old station too. D76: the same for your public points.
  const ownPoints = readOwnPoints(userId);
  const ownStories = settled(untypedSupabase
      .from('stories')
      .select('id, content, tags, system_tags')
      .eq('author_id', userId)
      .eq('visibility', 'public')
      .order('created_at', { ascending: false })
      .limit(OWN_STORY_LIMIT));
  const attData = ok(await settled(untypedSupabase
    .from('chat_messages')
    .select('attachment_kind, attachment_id, author_id, created_at')
    .eq('conversation_id', conversationId)
    .in('attachment_kind', ['point', 'story'])
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(CHAT_ATTACHMENT_LIMIT)));

  const attRows = (attData ?? []) as { attachment_kind: string; attachment_id: string | null; author_id: string | null }[];
  // Round 7, D94: "In this chat" is what others shared here; what only you shared is under "Your stories" and "Your points".
  const othersShared = new Set(attRows.filter((r) => r.author_id !== userId).map((r) => r.attachment_id));
  const sharedBy = (id: string): 'chat' | 'own' => (othersShared.has(id) ? 'chat' : 'own');
  const chatPointIds = Array.from(
    new Set(attRows.filter((r) => r.attachment_kind === 'point' && r.attachment_id).map((r) => r.attachment_id as string)),
  );
  const chatStoryIds = Array.from(
    new Set(attRows.filter((r) => r.attachment_kind === 'story' && r.attachment_id).map((r) => r.attachment_id as string)),
  );

  const topics: EligibleRoundTopic[] = [];
  if (chatPointIds.length > 0) {
    const [posRes, ptRes] = await Promise.all([
      settled(untypedSupabase.from('point_positions').select('point_id').eq('user_id', userId).in('point_id', chatPointIds)),
      settled(currentVersionsOnly(untypedSupabase.from('points').select('id, statement, visibility, tags, system_tags').in('id', chatPointIds))),
    ]);
    const posData = ok(posRes);
    const ptData = ok(ptRes);
    const myPointIds = new Set(((posData ?? []) as { point_id: string }[]).map((r) => r.point_id));
    const byId = new Map(((ptData ?? []) as PointRow[]).map((p) => [p.id, p]));
    for (const id of chatPointIds) {
      if (!myPointIds.has(id)) continue;
      const row = byId.get(id);
      if (row?.statement) topics.push({ ...pointTopic(id, row.statement, row.visibility), tags: rowTags(row), from: sharedBy(id) });
    }
  }

  const [chatStoriesRes, myStoriesRes] = await Promise.all([
    chatStoryIds.length > 0
      ? settled(untypedSupabase.from('stories').select('id, content, tags, system_tags').in('id', chatStoryIds))
      : Promise.resolve({ data: [], error: null } as ReadResult),
    ownStories,
  ]);
  const chatStories = ok(chatStoriesRes);
  const myPublicStories = ok(myStoriesRes);
  // What the chat holds comes first, then your own points, then your own stories.
  const myPoints = ownPointTopics(ok(await ownPoints), new Set(topics.map((t) => t.id)));

  const seenStories = new Set<string>();
  const addStories = (rows: unknown, from: (id: string) => 'chat' | 'own') => ((rows ?? []) as ({ id: string; content: string } & TaggedRow)[]).forEach((s) => {
    if (!s.id || seenStories.has(s.id)) return;
    seenStories.add(s.id);
    const trimmed = (s.content ?? '').replace(/\s+/g, ' ').trim();
    // D64: the row shows 120 characters; the search reads all of them.
    if (trimmed) topics.push({ kind: 'story', id: s.id, label: trimmed.slice(0, 120), text: trimmed, tags: rowTags(s), from: from(s.id) });
  });
  addStories(chatStories, sharedBy);
  topics.push(...myPoints);
  addStories(myPublicStories, () => 'own');
  return { topics, failed };
}

export async function getTopicPreview(
  pointId: string | null,
  storyId: string | null,
): Promise<{ kind: 'point' | 'story'; id: string; text: string } | null> {
  if (pointId) {
    // versions: single point already attached to this listening round
    const { data } = await untypedSupabase.from('points').select('id, statement').eq('id', pointId).maybeSingle();
    const row = data as { id: string; statement: string } | null;
    return row ? { kind: 'point', id: row.id, text: row.statement } : null;
  }
  if (storyId) {
    const { data } = await untypedSupabase.from('stories').select('id, content').eq('id', storyId).maybeSingle();
    const row = data as { id: string; content: string } | null;
    return row ? { kind: 'story', id: row.id, text: row.content } : null;
  }
  return null;
}

/** P1779: the canvas a round's point is on, told only to a player who can open it (owner and name for the canvas's checked position write). */
export interface RoundTopicCanvas {
  ownerId: string; name: string; ownerName: string; position: PositionType | null;
  /** For the source line: the canvas's shown title, the point's box tag, its newest published version, the owner's handle. */
  title?: string | null; box?: string | null; visibility?: 'public' | 'private'; versionName?: string | null; versionSeq?: number | null; ownerSlug?: string | null;
}
export interface RoundTopicPreview { kind: 'point' | 'story'; id: string; text: string; canvas?: RoundTopicCanvas | null }

function roundCanvas(raw: unknown): RoundTopicCanvas | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as { owner_id?: unknown; name?: unknown; owner_name?: unknown; position?: unknown; title?: unknown; box?: unknown; version_name?: unknown; version_seq?: unknown; owner_slug?: unknown; visibility?: unknown };
  const str = (v: unknown) => (typeof v === 'string' ? v : null);
  if (typeof c.owner_id !== 'string' || typeof c.name !== 'string') return null;
  const position = typeof c.position === 'string' && Object.hasOwn(POSITION_VALUES, c.position) ? (c.position as PositionType) : null;
  return {
    ownerId: c.owner_id, name: c.name, ownerName: str(c.owner_name) ?? '', position,
    title: str(c.title), box: str(c.box), versionName: str(c.version_name),
    versionSeq: typeof c.version_seq === 'number' ? c.version_seq : null, ownerSlug: str(c.owner_slug),
    visibility: c.visibility === 'public' ? 'public' : 'private',
  };
}

export async function getRoundTopicPreview(
  roundId: string | null | undefined,
  pointId: string | null,
  storyId: string | null,
): Promise<RoundTopicPreview | null> {
  if (!pointId && !storyId) return null;
  if (roundId) {
    const { data, error } = await untypedSupabase.rpc('lg_get_round_topic_preview', { p_round_id: roundId });
    if (!error && data && typeof data === 'object') {
      const row = data as { kind?: unknown; id?: unknown; text?: unknown; canvas?: unknown };
      if ((row.kind === 'point' || row.kind === 'story') && typeof row.id === 'string' && typeof row.text === 'string') {
        return { kind: row.kind, id: row.id, text: row.text, canvas: roundCanvas(row.canvas) };
      }
    }
    // P1779: the server's answer is per viewer (a canvas point shows only to someone who can open the canvas, and
    // nothing says which rounds those are). An answer of "nothing" stands; only a failed call falls back.
    if (!error) return null;
  }
  return getTopicPreview(pointId, storyId);
}
