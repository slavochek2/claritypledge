/**
 * P1631: the client calls of Clarify. Every rule (who may clarify what, the spend, the validation of the model's output, what
 * the owner may see) lives in the database functions and the `clarify-draft` edge function; nothing here decides access.
 * Busy, capped and failed are values the screen shows, never throws. A call that cannot be made at all throws.
 */
import { supabase } from '@/lib/supabase';
import { clearListReturnCache } from '@/lib/list-return-cache';
import { offerOf, str, type Row } from './clarify-draft-map';
import type { ChatCard, ClarifyChoiceFields, ClarifyOffer, ClarifyStoryFields } from './clarify-story-types';
export type { ChatCard } from './clarify-story-types';

export type ClarifyDraftState = 'queued' | 'running' | 'done' | 'refused' | 'failed' | 'capped' | 'ticks' | 'ask' | 'guesses';
export type OwnerPosition = import('@/app/types').PositionType | null;

export interface ClarifyCitedLine { id: string; text: string; at: string | null }
/** `tags`: the point's tags (P1722, only ever what the owner typed as #tags); absent is none. */
export interface ClarifyDraftPoint { id: string; statement: string; ownerPosition: OwnerPosition; tags?: string[] }
export type ClarifyVisibility = 'private' | 'public';
export interface ClarifyDraft extends ClarifyStoryFields, ClarifyChoiceFields {
  id: string;
  state: ClarifyDraftState;
  point: ClarifyDraftPoint | null;
  /** Two or three things to test instead, when the agent found no real disagreement (state `refused`). */
  suggestions: string[];
  errorCode: string | null;
  /** Lines the agent cited, resolved by the server from the chat itself, never model text, no names. */
  cited: ClarifyCitedLine[];
  /** When the draft was queued (ISO): places it among the owner's own messages in the thread. */
  createdAt: string;
  /** The card this card replaced (a refine), or null. A card that a newer done card names here is an earlier version. */
  refineTargetId: string | null;
  /** Kind of the chat the pressed message was in ('mirror' has no chat to publish into), or null when unknown. */
  sourceKind: string | null;
  /** The live cards of this point in chats (none: not published, or its cards were deleted). */
  published: ChatCard[];
  /** P1722: the owner's choice for this card. Absent is private. Public is applied at Publish (a new public point), never to the draft point itself. */
  visibility?: ClarifyVisibility;
  /** P1722: the draft was ever posted into a chat, so its visibility can no longer change. Absent is never. */
  everPublished?: boolean;
  /** P1722: no newer card was made from this one. Absent is true. */
  isLatest?: boolean;
  /** P1722: the server's verdict that going public needs the warning. Absent is true: an unknown answer warns. */
  publicWarning?: boolean;
}

export type StartClarifyResult =
  | { status: 'started'; draftId: string; threadRootId: string; mirrorConversationId: string }
  | { status: 'busy'; draftId: string | null; threadRootId: string | null; mirrorConversationId: string | null };

export type AnotherPointResult = { status: 'started'; draftId: string } | { status: 'busy'; draftId: string | null } | { status: 'refused'; code: string };
/** A message typed in the Clarify thread: posted and a run queued in one call. */
/** P1632 `state`: absent on the point path. A run starts when it is absent or 'queued'; 'ticks' waits for the owner. */
export type ClarifyMessageResult = { status: 'started'; draftId: string; kind?: 'point' | 'story'; state?: string } | { status: 'busy' } | { status: 'existing_story'; storyId: string };
export type RetryResult = { status: 'started' } | { status: 'busy' } | { status: 'refused'; code: string };
/** The server refusing a change is an answer, not a failure of the call: callers keep what the user typed and say so. */
export type ClarifyChangeResult = { status: 'ok'; offer?: ClarifyOffer } | { status: 'refused'; code: string };

async function call(name: string, args: Record<string, unknown>): Promise<Row> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) {
    throw new Error(`${name} failed: ${error.message}`);
  }
  return (data ?? {}) as Row;
}

export async function startClarify(sourceId: string): Promise<StartClarifyResult> {
  const r = await call('clarify_start', { p_source: sourceId });
  const draftId = str(r.draft_id);
  const threadRootId = str(r.thread_root_id);
  const mirrorConversationId = str(r.mirror_conversation_id);
  if (r.status === 'started' && draftId && threadRootId && mirrorConversationId) {
    return { status: 'started', draftId, threadRootId, mirrorConversationId };
  }
  if (r.status === 'busy') return { status: 'busy', draftId, threadRootId, mirrorConversationId };
  throw new Error('clarify_start: unexpected answer');
}

/** Clarify on a whole chat: `draftId` is null when no draft was asked for (New point); `empty` means the chat has nothing to clarify yet. */
export type StartClarifyChatResult =
  | { status: 'started'; draftId: string | null; threadRootId: string; mirrorConversationId: string }
  | { status: 'busy' }
  | { status: 'empty' };

/** The answer of a start call on a whole chat or a live recording (both return the same shape). */
function chatStartResult(r: Row, fn: string): StartClarifyChatResult {
  const threadRootId = str(r.thread_root_id);
  const mirrorConversationId = str(r.mirror_conversation_id);
  if (r.status === 'started' && threadRootId && mirrorConversationId) {
    return { status: 'started', draftId: str(r.draft_id), threadRootId, mirrorConversationId };
  }
  if (r.status === 'busy') return { status: 'busy' };
  if (r.status === 'empty') return { status: 'empty' };
  throw new Error(`${fn}: unexpected answer`);
}

export async function startClarifyChat(conversationId: string, { draft = true }: { draft?: boolean } = {}): Promise<StartClarifyChatResult> {
  const r = await call('clarify_start_chat', { p_conversation: conversationId, p_draft: draft });
  return chatStartResult(r, 'clarify_start_chat');
}

/** Clarify on the live recording of a room the caller holds a seat in: `empty` means nothing in their read set was recorded yet; `reused` is a second press in the same room. */
export async function startRecordingClarify(roomId: string): Promise<StartClarifyChatResult> {
  const r = await call('clarify_start_recording', { p_room: roomId });
  return chatStartResult(r, 'clarify_start_recording');
}

export async function anotherPoint(threadRoot: string, instruction?: string | null): Promise<AnotherPointResult> {
  const r = await call('clarify_another', { p_thread_root: threadRoot, ...(instruction ? { p_instruction: instruction } : {}) });
  const draftId = str(r.draft_id);
  if (r.status === 'started' && draftId) return { status: 'started', draftId };
  if (r.status === 'busy') return { status: 'busy', draftId };
  if (r.status === 'refused') return { status: 'refused', code: str(r.code) ?? 'refused' };
  throw new Error('clarify_another: unexpected answer');
}

/** `targetDraftId`: the card a Mention in chat names; the message refines that card instead of the latest. */
export async function clarifyMessage(threadRoot: string, text: string, targetDraftId?: string | null): Promise<ClarifyMessageResult> {
  const r = await call('clarify_message', { p_thread_root: threadRoot, p_text: text, ...(targetDraftId ? { p_target: targetDraftId } : {}) });
  clearListReturnCache(); // the draft row is written (P1364)
  const draftId = str(r.draft_id);
  const state = str(r.state);
  if (r.status === 'started' && draftId) return { status: 'started', draftId, ...(r.kind === 'point' || r.kind === 'story' ? { kind: r.kind } : {}), ...(state ? { state } : {}) };
  if (r.status === 'busy') return { status: 'busy' };
  const storyId = str(r.story_id);
  if (r.status === 'refused' && r.code === 'existing_story' && storyId) return { status: 'existing_story', storyId }; // nothing was posted
  throw new Error('clarify_message: unexpected answer');
}

/**
 * Decision 26: the owner picked guess `index` of a guesses row. `text` null sends the guess as it is; text is the owner's edit of it.
 * The server treats it as that text typed as the answer. A refusal (not_guesses, earlier_version, bad_index) is an answer, not a throw.
 */
export async function clarifyGuessPick(draftId: string, index: number, text: string | null): Promise<ClarifyMessageResult | { status: 'refused'; code: string }> {
  const r = await call('clarify_guess_pick', { p_draft: draftId, p_index: index, p_text: text });
  clearListReturnCache(); // a draft row is written (P1364)
  const newId = str(r.draft_id);
  const state = str(r.state);
  if (r.status === 'started' && newId) return { status: 'started', draftId: newId, ...(r.kind === 'point' || r.kind === 'story' ? { kind: r.kind } : {}), ...(state ? { state } : {}) };
  if (r.status === 'busy') return { status: 'busy' };
  if (r.status === 'refused') return { status: 'refused', code: str(r.code) ?? 'refused' };
  throw new Error('clarify_guess_pick: unexpected answer');
}

/** A queued draft whose run never started (the invoke failed): the server fails it, so it shows Retry. A draft already started or finished is left alone. */
export async function markClarifyFailed(draftId: string): Promise<void> {
  await call('clarify_mark_failed', { p_draft: draftId });
}

export async function retryClarify(draftId: string): Promise<RetryResult> {
  const r = await call('clarify_retry', { p_draft: draftId });
  if (r.status === 'busy') return { status: 'busy' };
  if (r.status === 'refused') return { status: 'refused', code: str(r.code) ?? 'refused' };
  return { status: 'started' };
}

const changeResult = (r: Row): ClarifyChangeResult => (r.status === 'refused' ? { status: 'refused', code: str(r.code) ?? 'refused' } : { status: 'ok' });

/** Owner only. Refused (someone else has a position, or there is no point) comes back as a value; a call that cannot be made throws. */
export async function editClarifyDraft(draftId: string, statement: string, tags?: string[]): Promise<ClarifyChangeResult> {
  return changeResult(await call('clarify_draft_edit', { p_draft: draftId, p_statement: statement, ...(tags ? { p_tags: tags } : {}) }));
}

export type SetVisibilityResult = { status: 'ok'; visibility: ClarifyVisibility; publicWarning: boolean } | { status: 'refused'; code: string };

/** Owner only, on the latest card of a never-published draft. Refused (published, earlier version) comes back as a value. */
export async function setClarifyVisibility(draftId: string, visibility: ClarifyVisibility): Promise<SetVisibilityResult> {
  const r = await call('clarify_set_visibility', { p_draft: draftId, p_visibility: visibility });
  if (r.status === 'refused') return { status: 'refused', code: str(r.code) ?? 'refused' };
  if (r.status === 'ok') return { status: 'ok', visibility: r.visibility === 'public' ? 'public' : 'private', publicWarning: r.public_warning !== false };
  throw new Error('clarify_set_visibility: unexpected answer');
}

/** Owner only; refused while the draft is queued or running (a value, not a throw). */
export async function deleteClarifyDraft(draftId: string): Promise<ClarifyChangeResult> {
  const r = await call('clarify_draft_delete', { p_draft: draftId });
  const done = changeResult(r);
  const offer = offerOf(r.offer);
  return done.status === 'ok' && offer ? { ...done, offer } : done;
}

export type PublishResult =
  | { status: 'published' | 'already'; messageId: string; conversationId: string; threadRootId: string | null; offer?: ClarifyOffer; linked?: boolean }
  | { status: 'refused'; code: string };

/** Owner only. Posts the card's point into the chat it came from; a refusal is an answer (a value), a call that cannot be made throws. */
export async function publishClarify(draftId: string, opts: { visibility?: ClarifyVisibility; warningAck?: boolean; expectedStatement?: string } = {}): Promise<PublishResult> {
  const r = await call('clarify_publish', {
    p_draft: draftId, p_client_id: crypto.randomUUID(), p_visibility: opts.visibility ?? 'private', p_warning_ack: opts.warningAck ?? false, p_expected_statement: opts.expectedStatement ?? null,
  });
  if (r.status === 'refused') return { status: 'refused', code: str(r.code) ?? 'refused' };
  const messageId = str(r.message_id);
  const conversationId = str(r.conversation_id);
  if ((r.status === 'published' || r.status === 'already') && messageId && conversationId) {
    const offer = offerOf(r.offer);
    return { status: r.status, messageId, conversationId, threadRootId: str(r.thread_root_id), ...(offer ? { offer } : {}), ...(typeof r.linked === 'boolean' ? { linked: r.linked } : {}) };
  }
  throw new Error('clarify_publish: unexpected answer');
}

/** True when the caller can read this private point and a live chat card of it exists (the point has no link and takes no story). A failed call throws. */
export async function isPointChatShared(pointId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('point_chat_shared', { p_point: pointId });
  if (error) throw new Error(`point_chat_shared failed: ${error.message}`);
  return data === true;
}

// P1744: the thread read lives in its own module (it takes a cancel signal); re-exported so callers and mocks keep this path
export { getActiveClarifyThread, getClarifyThread } from './clarify-thread-read';

/** One read for a whole Mirror conversation: Clarify root id -> how many of the caller's drafts it holds. Only the caller's own; anyone else gets {}. */
export async function getClarifyDraftCounts(conversationId: string): Promise<Record<string, number>> {
  const { data, error } = await supabase.rpc('clarify_draft_counts', { p_conversation: conversationId });
  if (error) {
    throw new Error(`clarify_draft_counts failed: ${error.message}`);
  }
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries((data ?? {}) as Row)) if (typeof v === 'number' && v > 0) out[k] = v;
  return out;
}

// the edge function's calls live in their own module; re-exported so callers and mocks keep this path
export { getClarifyAvailability, invokeClarifyDraft, type InvokeResult } from './clarify-invoke';
