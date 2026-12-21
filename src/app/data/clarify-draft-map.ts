/**
 * @file clarify-draft-map.ts
 * @description Maps a raw Clarify RPC row to a ClarifyDraft (pure; no network).
 */
import type { ClarifyLine, ClarifyOffer, ClarifySource, ClarifyStoryFields } from './clarify-story-types';
import type { ClarifyCitedLine, ClarifyDraft, ClarifyDraftState, OwnerPosition } from './clarify-service';

export type Row = Record<string, unknown>;
export const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const STATES: ClarifyDraftState[] = ['queued', 'running', 'done', 'refused', 'failed', 'capped', 'ticks', 'ask', 'guesses'];

/** P1632 decision 26: a guess run that failed or hit the daily limit is shown as the question it replaced, so the question is never lost. */
function stateOf(d: Row): ClarifyDraftState | undefined {
  const state = STATES.find((s) => s === d.state);
  return d.run_kind === 'guess' && (state === 'failed' || state === 'capped') ? 'ask' : state;
}

/** The other half the server offered, or null. */
export function offerOf(v: unknown): ClarifyOffer | null {
  const o = (v ?? {}) as Row;
  const draftId = str(o.draft_id);
  const state = str(o.state);
  return draftId && state ? { kind: str(o.kind) ?? '', draftId, state } : null;
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === 'string' && t !== '') : []);
const num = (v: unknown): number | null => (typeof v === 'number' ? v : null);

function linesOf(v: unknown): ClarifyLine[] {
  return Array.isArray(v) ? v.flatMap((raw) => {
    const l = (raw ?? {}) as Row;
    const id = str(l.id);
    return id && typeof l.text === 'string' ? [{ id, text: l.text }] : [];
  }) : [];
}

function sourceOf(v: unknown): ClarifySource | null {
  const s = (v ?? {}) as Row;
  const id = str(s.id);
  return id ? { id, kind: str(s.kind) ?? '', name: str(s.name), cut: s.cut === true, charsKept: num(s.chars_kept), charsTotal: num(s.chars_total) } : null;
}

/** P1632: the story fields, only on an answer that has them. */
function storyFields(d: Row): ClarifyStoryFields {
  if (d.kind !== 'point' && d.kind !== 'story') return {};
  const plan = (['none', 'ready', 'tick', 'ask'] as const).find((p) => p === d.story_plan);
  return {
    kind: d.kind,
    storyText: str(d.story_text), storyTags: strings(d.story_tags), replyText: str(d.reply_text),
    linkPointId: str(d.link_point_id), linkStoryId: str(d.link_story_id), docId: str(d.doc_id),
    publishedStoryId: str(d.published_story_id), storyPublished: d.story_published === true, storyCards: publishedOf(d.story_cards),
    partnerGone: d.partner_gone === true, toChat: d.to_chat === true, visibilityLocked: d.visibility_locked === true,
    storyPlan: plan, offerState: str(d.offer_state), offerKind: str(d.offer_kind),
    tickLines: linesOf(d.tick_lines), tickedLineIds: strings(d.ticked_line_ids), twoLabels: d.two_labels === true,
    source: sourceOf(d.source),
    runKind: d.run_kind === 'guess' ? 'guess' : null,
    // at most 3, each shown in full; only a row showing its guesses has them
    guesses: d.state === 'guesses' ? strings(d.guesses).map((g) => g.trim()).filter((g) => g !== '').slice(0, 3) : [],
    guessPicked: num(d.guess_picked),
    guessPlace: str(d.guess_place),
    guessState: d.run_kind === 'guess' && (d.guess_state === 'queued' || d.guess_state === 'running') ? d.guess_state : null,
    // decision 27: a guess run stopped by the daily limit or a failure (not by the owner's own answer) also offers "Write it myself" (a capped row keeps state 'ask' and carries error_code 'capped')
    guessStopped: d.run_kind === 'guess' && (d.state === 'capped' || (d.state === 'failed' && d.error_code !== 'answered') || (d.state === 'ask' && d.error_code === 'capped')),
  };
}

function citedOf(v: unknown): ClarifyCitedLine[] {
  const flat = Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v as Row).flatMap((x) => (Array.isArray(x) ? x : [])) : [];
  const seen = new Set<string>();
  const out: ClarifyCitedLine[] = [];
  for (const raw of flat) {
    const l = (raw ?? {}) as Row;
    const id = str(l.id);
    if (!id || seen.has(id) || typeof l.text !== 'string') continue;
    seen.add(id);
    out.push({ id, text: l.text, at: str(l.at) });
  }
  return out;
}

export function mapDraft(raw: unknown): ClarifyDraft | null {
  const d = (raw ?? {}) as Row;
  const id = str(d.id) ?? str(d.draft_id);
  const state = stateOf(d);
  if (!id || !state) return null;
  const p = d.point as Row | null | undefined;
  const pid = p ? str(p.id) : null;
  return {
    id,
    state,
    point: p && pid && typeof p.statement === 'string'
      ? { id: pid, statement: p.statement, ownerPosition: (str(p.owner_position) as OwnerPosition), tags: Array.isArray(p.tags) ? p.tags.filter((t): t is string => typeof t === 'string' && t !== '') : [] }
      : null,
    // distinct, so a chip's key (its text) is unique
    suggestions: Array.isArray(d.suggestions) ? [...new Set(d.suggestions.filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.trim()))] : [],
    errorCode: str(d.error_code),
    cited: d.kind === 'story' ? linesOf(d.cited_lines).map((l) => ({ ...l, at: null })) : citedOf(d.cited),
    createdAt: str(d.created_at) ?? '',
    refineTargetId: str(d.refine_target_id),
    sourceKind: str(d.source_kind),
    published: publishedOf(d.published),
    visibility: d.visibility === 'public' ? 'public' : 'private',
    everPublished: d.ever_published === true,
    isLatest: d.kind === 'story' ? d.is_latest_story === true : d.is_latest !== false,
    publicWarning: d.public_warning !== false,
    pressHidden: d.press_hidden === true,
    pressChosen: d.press_chosen === true,
    topicPick: d.topic_pick === true,
    ...storyFields(d),
  };
}

function publishedOf(v: unknown): ClarifyDraft['published'] {
  if (!Array.isArray(v)) return [];
  return v.flatMap((raw) => {
    const x = (raw ?? {}) as Row;
    const conversationId = str(x.conversation_id);
    const messageId = str(x.message_id);
    return conversationId && messageId ? [{ conversationId, messageId, threadRootId: str(x.thread_root_id) }] : [];
  });
}
