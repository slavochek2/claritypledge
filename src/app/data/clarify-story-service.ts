/**
 * @file clarify-story-service.ts
 * @description P1632: the client calls for stories in Clarify. Every rule is the server's; a refusal is an answer (a value), a call that cannot be made throws.
 */
import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { offerOf, str, type Row } from './clarify-draft-map';
import type { ClarifyVisibility } from './clarify-service';
import type { ClarifyOffer, ClarifyStartKind } from './clarify-story-types';

async function call(name: string, args: Record<string, unknown>): Promise<Row> {
  const { data, error } = await supabase.rpc(name, args);
  clearListReturnCache(); // every call here writes a draft, a story or a link (P1364)
  if (error) throw new Error(`${name} failed: ${error.message}`);
  return (data ?? {}) as Row;
}

function refusedOf(r: Row): { status: 'refused'; code: string; storyId?: string } {
  const storyId = str(r.story_id);
  return { status: 'refused', code: str(r.code) ?? 'refused', ...(storyId ? { storyId } : {}) };
}

/** `cardMessageId`: pressed on a point card in a chat (decision 31): the card's message id, so Publish binds the story to that card. */
export interface StoryStart { kind: ClarifyStartKind; pointId?: string; storyId?: string; docId?: string; cardMessageId?: string }
export type StartStoryResult =
  /** `run`: decision 26, a guess run the start queued (run it once), or null when the thread only asks. `reopened`: the same press again opened the
   * owner's existing thread of it (no new thread, no draft, no run). */
  | { status: 'started' | 'busy'; threadRootId: string; mirrorConversationId: string; run?: ClarifyOffer | null; reopened?: boolean }
  /** Both thread ids are null when the owner has no Mirror. */
  | { status: 'existing_story'; storyId: string; threadRootId: string | null; mirrorConversationId: string | null }
  | { status: 'unverified' | 'story_in_doc' | 'no_mirror' }
  | { status: 'refused'; code: string };

export async function startClarifyStory(s: StoryStart): Promise<StartStoryResult> {
  const r = await call('clarify_start_story', { p_kind: s.kind, p_point: s.pointId ?? null, p_story: s.storyId ?? null, p_doc: s.docId ?? null, ...(s.cardMessageId ? { p_card: s.cardMessageId } : {}) });
  const threadRootId = str(r.thread_root_id);
  const mirrorConversationId = str(r.mirror_conversation_id);
  if ((r.status === 'started' || r.status === 'busy') && threadRootId && mirrorConversationId) {
    return {
      status: r.status, threadRootId, mirrorConversationId,
      ...(r.status === 'started' && str(r.draft_id) ? { run: offerOf(r) } : {}), ...(r.status === 'started' && r.reopened === true ? { reopened: true } : {}),
    };
  }
  const storyId = str(r.story_id);
  if (r.status === 'existing_story' && storyId) return { status: 'existing_story', storyId, threadRootId, mirrorConversationId };
  if (r.status === 'unverified' || r.status === 'story_in_doc' || r.status === 'no_mirror') return { status: r.status };
  if (r.status === 'refused') return refusedOf(r);
  throw new Error('clarify_start_story: unexpected answer');
}

export interface ReadFile { name: string; text: string; truncated: boolean; total: number }
export type ReadFileResult = { ok: true; file: ReadFile } | { ok: false; code: string };

/** The server reads the file to text and stores nothing. A refusal is a code. */
export async function readClarifyFile(file: File): Promise<ReadFileResult> {
  const body = new FormData();
  body.append('file', file);
  const { data, error } = await supabase.functions.invoke('clarify-draft', { body });
  clearListReturnCache(); // the drift guard (P1364) counts any call of this function as a writer
  if (error) {
    const response = (error as { context?: Response }).context;
    const parsed = response && typeof response.clone === 'function' ? ((await response.clone().json().catch(() => ({}))) as Row) : {};
    return { ok: false, code: str(parsed.code) ?? 'FAILED' };
  }
  const r = (data ?? {}) as Row;
  if (typeof r.text !== 'string') return { ok: false, code: 'FAILED' };
  return { ok: true, file: { name: str(r.name) ?? '', text: r.text, truncated: r.truncated === true, total: typeof r.total === 'number' ? r.total : r.text.length } };
}

export type StartFileResult =
  | { status: 'started'; draftId: string; threadRootId: string; mirrorConversationId: string }
  | { status: 'busy'; threadRootId: string | null; mirrorConversationId: string | null }
  | { status: 'empty' | 'no_mirror' };

export async function startClarifyFile(f: ReadFile): Promise<StartFileResult> {
  const r = await call('clarify_start_file', { p_name: f.name, p_text: f.text, p_truncated: f.truncated, p_total: f.total });
  const draftId = str(r.draft_id);
  const threadRootId = str(r.thread_root_id);
  const mirrorConversationId = str(r.mirror_conversation_id);
  if (r.status === 'started' && draftId && threadRootId && mirrorConversationId) return { status: 'started', draftId, threadRootId, mirrorConversationId };
  if (r.status === 'busy') return { status: 'busy', threadRootId, mirrorConversationId };
  if (r.status === 'empty' || r.status === 'no_mirror') return { status: r.status };
  throw new Error('clarify_start_file: unexpected answer');
}

export type TickResult = { status: 'started'; draftId: string; twoLabels: boolean } | { status: 'ask' | 'busy' } | { status: 'refused'; code: string };

export async function tickClarifyLines(draftId: string, lineIds: string[]): Promise<TickResult> {
  const r = await call('clarify_tick_lines', { p_draft: draftId, p_line_ids: lineIds });
  if (r.status === 'started') return { status: 'started', draftId, twoLabels: r.two_labels === true };
  if (r.status === 'ask' || r.status === 'busy') return { status: r.status };
  if (r.status === 'refused') return refusedOf(r);
  throw new Error('clarify_tick_lines: unexpected answer');
}

export async function editClarifyStory(draftId: string, text: string): Promise<{ status: 'ok' } | { status: 'refused'; code: string }> {
  const r = await call('clarify_story_edit', { p_draft: draftId, p_text: text });
  return r.status === 'refused' ? refusedOf(r) : { status: 'ok' };
}

export type StoryPublishResult =
  | { status: 'published' | 'already'; storyId: string; visibility: ClarifyVisibility | null; linked: boolean; offer: ClarifyOffer | null }
  | { status: 'refused'; code: string; storyId?: string };

/** One story however often it is pressed: a retry answers 'already'. */
export async function publishClarifyStory(draftId: string, o: { visibility: ClarifyVisibility; warningAck: boolean; expectedText: string }): Promise<StoryPublishResult> {
  const r = await call('clarify_story_publish', { p_draft: draftId, p_client_id: crypto.randomUUID(), p_visibility: o.visibility, p_warning_ack: o.warningAck, p_expected_text: o.expectedText });
  if (r.status === 'refused') return refusedOf(r);
  const storyId = str(r.story_id);
  if ((r.status === 'published' || r.status === 'already') && storyId) {
    return { status: r.status, storyId, visibility: r.visibility === 'public' || r.visibility === 'private' ? r.visibility : null, linked: r.linked === true, offer: offerOf(r.offer) };
  }
  throw new Error('clarify_story_publish: unexpected answer');
}
