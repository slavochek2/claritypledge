/**
 * @file call-listening-canvas.ts
 * @description P1779: Clarity Canvas points both players can open, for a listening round. The server decides who can
 * open what (`lg_list_canvas_round_points`); the client sends only ids and the search text, plus the box tags whose
 * shown title matches that text (box titles live in the client, `CANVAS_BOXES`).
 */
import { POSITION_VALUES, type PositionType } from '@/app/types';
import { supabase } from '@/lib/supabase';
import { CANVAS_BOXES, canvasTitle } from '@/lib/canvas-boxes';
import type { EligibleRoundTopic } from './call-listening-types';

export const CANVAS_POINTS_PAGE = 50;

interface Row {
  point_id: string;
  statement: string;
  box: string | null;
  canvas_id: string;
  canvas_name: string;
  canvas_title: string | null;
  owner_id: string;
  owner_name: string | null;
  has_position: boolean;
  visibility?: string | null;
  owner_slug?: string | null;
  my_position?: string | null;
  version_name?: string | null;
  version_seq?: number | null;
}

interface RpcClient {
  rpc: (fn: string, params: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
}
const rpcClient = supabase as unknown as RpcClient;

/** The box tags whose shown title contains the search text. */
export function boxTagsMatching(query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return CANVAS_BOXES.filter((b) => b.title.toLowerCase().includes(q)).map((b) => b.tag);
}

export function boxTitle(tag: string | null | undefined): string {
  return CANVAS_BOXES.find((b) => b.tag === tag)?.title ?? '';
}

function toTopic(r: Row): EligibleRoundTopic {
  return {
    kind: 'point',
    id: r.point_id,
    label: r.statement,
    visibility: r.visibility === 'public' ? 'public' : 'private',
    canvas: {
      id: r.canvas_id,
      name: r.canvas_name,
      title: r.canvas_title?.trim() || canvasTitle(r.canvas_name),
      ownerId: r.owner_id,
      ownerName: r.owner_name ?? '',
      box: r.box ?? '',
      ownerSlug: r.owner_slug ?? undefined,
      versionName: r.version_name ?? undefined,
      versionSeq: r.version_seq ?? undefined,
    },
    hasPosition: r.has_position,
    myPosition: r.my_position && Object.hasOwn(POSITION_VALUES, r.my_position) ? (r.my_position as PositionType) : null,
  };
}

export async function listCanvasRoundPoints(input: {
  conversationId: string;
  listenerId: string;
  query?: string;
  offset?: number;
}): Promise<{ topics: EligibleRoundTopic[]; hasMore: boolean }> {
  const query = input.query?.trim() ?? '';
  const { data, error } = await rpcClient.rpc('lg_list_canvas_round_points', {
    p_conversation_id: input.conversationId,
    p_listener_id: input.listenerId,
    p_query: query || null,
    p_box_tags: query ? boxTagsMatching(query) : null,
    p_offset: input.offset ?? 0,
  });
  if (error) throw new Error(error.message);
  const payload = (data ?? {}) as { items?: Row[]; has_more?: boolean };
  return { topics: (payload.items ?? []).map(toTopic), hasMore: payload.has_more === true };
}
