/**
 * P1536: the words of a canvas thread that belong to the founder, in one place. Everything else a canvas thread says is
 * plain function text next to the control that uses it.
 */

// Edge-shared, so the Copy prompt, the drafting prompt and the empty-box questions read one text (precedent: api.ts imports participant-name.ts).
import { canvasSaid } from '@/app/data/canvas-words';
import { copyOf, follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import {
  BOX_DEFINITIONS, LEAD_POINT_RULE, MAX_POINT_WORDS, MAX_POINTS_PER_BOX, NAMING_RULE, ROUTING_RULE, THIRD_PERSON_RULE, copyPromptSection, globalRulesText,
} from '../../../../supabase/functions/_shared/canvas-box-definitions.ts';
// The approved reply sentences are the server's (one source).
import { WORDS } from '../../../../supabase/functions/_shared/canvas-reply-table.ts';

/**
 * What opens a canvas thread: one message that says what the mirror will do, and a steps card. The steps are founder-approved
 * 2026-10-27 and "Want to save time?" follows the founder's own wording of 2026-10-28. The message itself is J1's proposed sentence:
 * [FOUNDER DECISION F1: the opener message text, in the spec's J1]. No "Clarity Canvas" label in it (W8 removed that label). Shown in a canvas with
 * no base version only; drawn by the client, never stored, and never folded away.
 */
export let CANVAS_OPENER_ASK = follow(() => t`Give your mirror agent anything about your business: files, links, a few lines. It drafts your canvas.`, (words) => { CANVAS_OPENER_ASK = words; });
export let CANVAS_STEPS_TITLE = follow(() => t`Want to save time?`, (words) => { CANVAS_STEPS_TITLE = words; });
export let CANVAS_STEP_PASTE = follow(() => t`Paste it into the AI chat that knows your business best (ChatGPT, Claude…)`, (words) => { CANVAS_STEP_PASTE = words; });
export let CANVAS_STEP_UPLOAD = follow(() => t`Upload the answer here`, (words) => { CANVAS_STEP_UPLOAD = words; });
export let PROMPT_PREVIEW_LABEL = follow(() => t`What gets copied`, (words) => { PROMPT_PREVIEW_LABEL = words; });
export let COPY_PROMPT_LABEL = follow(() => t`Copy prompt`, (words) => { COPY_PROMPT_LABEL = words; });
/** What the Copy prompt button says for about two seconds after the prompt reached the clipboard. */
export let COPIED_LABEL = follow(() => t`Copied`, (words) => { COPIED_LABEL = words; });
export let UPLOAD_LABEL = follow(() => t`Upload`, (words) => { UPLOAD_LABEL = words; });
/** P1618: the composer's hint on a canvas thread while its Upload button is live. */
export let CANVAS_REPLY_HINT = follow(() => t`Reply, or upload a file`, (words) => { CANVAS_REPLY_HINT = words; });

// founder may edit (reviewed by Gemini and Codex, 2026-10-28; box text and rules from the shared definitions, Design v6 S2)
/**
 * The prompt the owner copies into their own AI: ONE markdown text (D11). Head: the writing rules and the one-sale-loop rule.
 * Body: the file's shape (one section per canvas, each starting "This canvas is about <group>.", then the nine headings in
 * order) and, under each heading, its definition and shape. Every box word comes from the shared definitions module.
 */
// i18n-ignore-statement: an AI reads it, and the import finds the nine English headings in the answer
export const CANVAS_OWN_AI_PROMPT = [
  // P1658 revision 4: "short" moved to the per-point line, which now states the word cap (v10-copy-word-budget.md lists every cut).
  // Revision 4 fix round: "nine sections about my business" cut. Below, a "section" is one canvas, holding nine headings; "about my business"
  // is the next paragraph's first line.
  'Help me draft my Clarity Canvas, open to disagreement.',
  '',
  // P1658 founder test: an owner's AI that read one file asked five questions instead of looking. It looks first (own business only, this chat or
  // project, never the web), and asks only when most headings would stay empty. No "newest wins": rule 7 keeps dropped directions. The "Source:" line below names these sources, so rule 1 covers them.
  `First read what you can reach about my own business (not clients' or employers'): our past chats, your memory of me, files in this chat or project; not the web. Only if most headings would stay empty, ask up to five questions, wait, then write.`,
  '',
  'Rules:',
  globalRulesText('owner'),
  '',
  // P1658 v9: the word cap (1100, pinned; 1120 from revision 6, founder's call) paid for the state rule, the two routing destinations and the label-free shapes; every cut is
  // listed in the v9 report. "If I have more than one business" was rule 7's "give each its own canvas" said twice.
  'Return only ONE Markdown file. One section per canvas, my main focus first, each starting "This canvas is about <group>." naming who it is for. Each has the nine headings below, in order, without the lines under them.',
  // P1658 revision 4 (founder: "It's like long sentences. It has to be short"): the word cap replaces "at most 300 characters"; the engine
  // still cuts at MAX_STATEMENT_CHARS as a backstop. Same measure as the drafting prompt's per-point line: the contrast is ", not" (a bare "not",
  // as in "who do not use an accountant", is no contrast) and the clause markers are the spec's list.
  `- Up to ${MAX_POINTS_PER_BOX} points per heading, each one idea: one sentence, at most ${MAX_POINT_WORDS} words, no ";" or "then", at most one ", not"/"ahead of", at most one who/whose/which/where/while/but/if/unless/even when.`,
  `- ${THIRD_PERSON_RULE.plain}`,
  // v9: one line in place of four per-heading "Leave out why" sentences.
  '- A point never says why.',
  `- ${ROUTING_RULE.plain}`,
  `- ${LEAD_POINT_RULE.plain}`,
  '- Examples inside a definition show the form only. Never reuse their businesses, numbers or claims.',
  // P1658 revision 5 (founder, 2026-11-25): the word cap paid for the routing line's two new sentences (only Customer Segments names the
  // customers; no point repeats another) and Customer Segments' "never a subset". "add one line starting" became "add a ... line", "if there
  // is none" became "with none" and "leave the point out" became "drop the point".
  '- Under each point, add "Source:" naming where it comes from. Never invent one; with none, drop the point.',
  '- Under an empty heading write only: Not known yet.',
  `- ${NAMING_RULE}`,
  '',
  "Below, 'you' means me, the business owner.",
  '',
  'This canvas is about <group>.',
  '',
  ...BOX_DEFINITIONS.flatMap((b) => [copyPromptSection(b), '']),
].join('\n').trimEnd();

/** What an owner at the cap of open canvas drafts is told, wherever the refusal shows (a start, a first note). */
export let TOO_MANY_DRAFTS_TEXT = follow(() => t`You have too many open canvas drafts. Publish or discard one first.`, (words) => { TOO_MANY_DRAFTS_TEXT = words; });

/** "Open" is the Artifacts page's word for going to a canvas. */
export let OPEN_LABEL = follow(() => t`Open`, (words) => { OPEN_LABEL = words; });
/** 3c X10, the mirror-chat card's one button by state [FOUNDER DECISION: wording table, "Open draft · View"]; a discarded card has none. */
export let OPEN_DRAFT_LABEL = follow(() => t`Open draft`, (words) => { OPEN_DRAFT_LABEL = words; });
export let VIEW_LABEL = follow(() => t`View`, (words) => { VIEW_LABEL = words; });
export function cardButtonLabel(state: 'draft' | 'published' | 'discarded'): string | null {
  return state === 'draft' ? OPEN_DRAFT_LABEL : state === 'published' ? VIEW_LABEL : null;
}

/**
 * What a canvas thread's card says about its state (3c X10, X5): an open draft is the (Draft) tag and, when known, its number; a published
 * version is `v2 · date` with no state word (a version with no Draft tag is published); a discarded draft says "Discarded draft". `lead` is what
 * identifies it and gives way first on a phone; `tag` says to draw the (Draft) tag; `state` is the words that never truncate.
 */
export function versionStateParts(data: { state: 'draft' | 'published' | 'discarded'; label: string; nextSeq?: number | null }): { lead: string | null; tag: boolean; state: string | null } {
  if (data.state === 'published') return { lead: data.label, tag: false, state: null };
  if (data.state === 'discarded') return { lead: null, tag: false, state: t`Discarded draft` };
  return { lead: data.nextSeq && data.nextSeq > 0 ? `v${data.nextSeq}` : null, tag: true, state: null };
}

/**
 * A closed canvas thread's line, in the place of its composer (J11, X11) [FOUNDER DECISION: wording table; "This draft was discarded." is the default,
 * "Published as v3." is J11's own text]. The number is the version the draft became; when it cannot be read the line still says it was published.
 */
export let DISCARDED_THREAD_LINE = follow(() => t`This draft was discarded.`, (words) => { DISCARDED_THREAD_LINE = words; });
export const publishedAsLine = (seq: number | undefined): string => (seq ? t`Published as v${seq}.` : t`Published.`);

/** What a draft is called wherever it is labelled (the canvas page, Artifacts): "v3 · Draft". */
export function draftLabel(nextSeq: number | null): string {
  return nextSeq && nextSeq > 0 ? t`v${nextSeq} · Draft` : t`Draft`;
}

/** The thread header: a draft with no base version is a new canvas; one with a base version is a draft of that canvas (S4.6). */
export let NEW_CANVAS_TITLE = follow(() => t`New canvas`, (words) => { NEW_CANVAS_TITLE = words; });
export let DRAFT_TITLE = follow(() => t`Draft`, (words) => { DRAFT_TITLE = words; });
/** 3c X11: the panel header of a canvas thread that is published or discarded (the chat's own thread title) [FOUNDER DECISION: wording]. */
export let CLOSED_THREAD_TITLE = follow(() => t`Thread`, (words) => { CLOSED_THREAD_TITLE = words; });

/** The menu item that opens a new canvas thread from the mirror. */
export let NEW_CANVAS_LABEL = follow(() => t`New canvas`, (words) => { NEW_CANVAS_LABEL = words; });
/** 3c X3: the + on the mirror chat's composer creates; its second item clones a published version. [FOUNDER DECISION: wording, built as written in the spec's wording table.] */
export let CLONE_VERSION_LABEL = follow(() => t`Modify a canvas`, (words) => { CLONE_VERSION_LABEL = words; });
export let CREATE_LABEL = follow(() => t`Create`, (words) => { CREATE_LABEL = words; });

/** A button tapped after its question closed (the server refused the mark, or answers a stale tap): the approved sentence, the server's. */
export let STALE_BUTTON_TEXT = follow(() => canvasSaid(WORDS.staleButton), (words) => { STALE_BUTTON_TEXT = words; });

/** The screen is behind (`stale_view`) on a send and on offers: one sentence (P1653 table C). */
export let STALE_VIEW_TEXT = follow(() => t`This draft changed since you last looked. Check it, then try again.`, (words) => { STALE_VIEW_TEXT = words; });

/** One sentence per refusal of a run or an upload. */
export const DRAFT_ERROR_TEXT: Record<string, string> = copyOf(() => ({
  STALE_VIEW: STALE_VIEW_TEXT,
  BUSY: t`A draft is already being written. It will show here when it is done.`,
  // P1653 inventory (founder approved 2026-11-10): the sentences are the server's WORDS (one source); the client keeps none of its own.
  LIMIT: canvasSaid(WORDS.fileLimit),
  REVISION_CAP: t`This draft has used all its revisions. Publish it, or discard it and start a new draft.`,
  TERMS_NOT_ACCEPTED: t`Accept the updated terms to use your mirror agent.`,
  DISABLED: t`Canvas drafting is not available right now.`,
  NOT_AVAILABLE: t`This draft is not available.`,
  TOO_LARGE: canvasSaid(WORDS.fileTooLarge),
  UNSUPPORTED: canvasSaid(WORDS.unsupported),
  UNREADABLE: canvasSaid(WORDS.unreadable),
  DRAFT_CLOSED: t`This draft is closed.`,
  CAPPED: t`Canvas drafting has reached today's limit. Try again tomorrow.`,
  BAD_REQUEST: t`That did not go through. Try again.`,
  FAILED: t`That did not go through. Try again.`,
}));

/**
 * P1653: texts that belong to a FILE only (the same code on a message run means something else, so they stay out of DRAFT_ERROR_TEXT, which
 * every start refusal reads). `READING_LIMITED` is a provider limit on reading the file (never the owner's daily limit, which is CAPPED) and
 * `READING_FAILED` is the reading service failing on a file that may be fine.
 */
export const UPLOAD_ERROR_TEXT: Record<string, string> = copyOf(() => ({
  TIMEOUT: canvasSaid(WORDS.fileTimeout),
  READING_LIMITED: canvasSaid(WORDS.fileCapped),
  READING_FAILED: canvasSaid(WORDS.fileModelError),
}));

/** `not_retryable`: one sentence per kind of run (P1653 table C). */
export let NOT_RETRYABLE_FILE_TEXT = follow(() => canvasSaid(WORDS.notRetryableFile), (words) => { NOT_RETRYABLE_FILE_TEXT = words; });
export let NOT_RETRYABLE_VOICE_TEXT = follow(() => canvasSaid(WORDS.notRetryableVoice), (words) => { NOT_RETRYABLE_VOICE_TEXT = words; });
export let NOT_RETRYABLE_OTHER_TEXT = follow(() => canvasSaid(WORDS.notRetryableOther), (words) => { NOT_RETRYABLE_OTHER_TEXT = words; });
export function notRetryableText(inputKind: string | null | undefined): string {
  return inputKind === 'file' ? NOT_RETRYABLE_FILE_TEXT : inputKind === 'voice' ? NOT_RETRYABLE_VOICE_TEXT : NOT_RETRYABLE_OTHER_TEXT;
}

/** `NOT_READY` (P1653 table C): a voice note still being transcribed, or a retried upload with no file kept. */
export let NOT_READY_VOICE_TEXT = follow(() => canvasSaid(WORDS.notReadyVoice), (words) => { NOT_READY_VOICE_TEXT = words; });
export let NOT_READY_FILE_TEXT = follow(() => canvasSaid(WORDS.notReadyFile), (words) => { NOT_READY_FILE_TEXT = words; });
export const notReadyText = (inputKind: string | null | undefined): string => (inputKind === 'voice' ? NOT_READY_VOICE_TEXT : NOT_READY_FILE_TEXT);

/**
 * What a refused START of a run says (`r.start.code`): `BUSY` from the edge does not prove a draft is being written (WORDS.busyStart), `NOT_READY`
 * is a voice note still preparing or a retried upload with no file (by the run's input kind), every other code its DRAFT_ERROR_TEXT sentence
 * (undefined: nothing to say).
 */
export function startRefusedText(code: string, inputKind?: string | null): string | undefined {
  if (code === 'BUSY') return canvasSaid(WORDS.busyStart);
  if (code === 'NOT_READY') return notReadyText(inputKind);
  return DRAFT_ERROR_TEXT[code];
}

/**
 * §2 "Composer send slot". [FOUNDER DECISION F1: the four sentences below; the spec quotes them.]
 * The slot reads a status while the next Send must wait (the owner keeps typing), and at the cap the composer gives way to a sentence.
 */
export let SEND_SLOT_UPDATING = follow(() => t`Updating…`, (words) => { SEND_SLOT_UPDATING = words; });
/** P1529: the same slot while the run's start was refused (the draft stays busy until Try again, shown under the message). [FOUNDER DECISION: copy] */
export let SEND_SLOT_NOT_UPDATED = follow(() => t`Not updated`, (words) => { SEND_SLOT_NOT_UPDATED = words; });
export let SEND_SLOT_ELSEWHERE = follow(() => t`Another of your canvases is updating.`, (words) => { SEND_SLOT_ELSEWHERE = words; });
export let UPLOAD_WAITS_LABEL = follow(() => t`Upload waits for the update`, (words) => { UPLOAD_WAITS_LABEL = words; });
/** D7 / J6 / D15: Undo sits under the mirror's reply of the newest applied run; while an update runs its spot is a status. [FOUNDER DECISION: wording, built as written; the spec quotes "Undo", "Undone." and "Undone".] */
export let UNDO_LABEL = follow(() => t`Undo`, (words) => { UNDO_LABEL = words; });
export let UNDO_WAITS_LABEL = follow(() => t`Undo waits for the update`, (words) => { UNDO_WAITS_LABEL = words; });
export let UNDONE_MARK = follow(() => t`Undone`, (words) => { UNDONE_MARK = words; });
/** The read that says where Undo goes failed: said, with a Try again (never a silent absence). [FOUNDER DECISION: wording] */
export let UNDO_LOAD_FAILED_TEXT = follow(() => t`Undo did not load.`, (words) => { UNDO_LOAD_FAILED_TEXT = words; });
export let UNDO_RETRY_LABEL = follow(() => t`Try again`, (words) => { UNDO_RETRY_LABEL = words; });
/** The two-tab case: this tab's Undo named a run or a revision that is no longer the draft's. [FOUNDER DECISION: wording] */
/** P1621 round 3: said in the Undo spot, as a status, when a hand save, Edit or Remove closed Undo. [FOUNDER DECISION: wording approved in the round 3 review.] */
export let UNDO_OFF_BY_HAND_TEXT = follow(() => t`Undo is off because you edited by hand.`, (words) => { UNDO_OFF_BY_HAND_TEXT = words; });
export let UNDO_STALE_TEXT = follow(() => t`This draft changed since you last looked. Check it, then try Undo again.`, (words) => { UNDO_STALE_TEXT = words; });
/** The server's cap on used runs of one draft (`cap_reached`, the 30th used run); `runCount` counts them. */
/**
 * 3c X8: the line the mirror agent opens a draft's thread with when the draft has a base (drawn on screen from the base's number; never stored).
 * [FOUNDER DECISION: wording, built as written in the spec's wording table.]
 */
export const baseDraftLine = (seq: number | null): string => {
  const v = seq ? `v${seq}` : t`this version`;
  return t`This is a new draft from ${v}. Tell me what to change. Readers keep seeing ${v} until you publish.`;
};

export const REVISION_CAP_RUNS = 30;
export let CAP_LINE = follow(() => t`This draft has had 30 updates.`, (words) => { CAP_LINE = words; });
export let CAP_PUBLISH_LINE = follow(() => t`This draft has had 30 updates. Publish it to keep going.`, (words) => { CAP_PUBLISH_LINE = words; });
export let START_OVER_LABEL = follow(() => t`Start over`, (words) => { START_OVER_LABEL = words; });

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** The file kinds the server reads (it answers UNSUPPORTED for anything else). */
export const UPLOAD_ACCEPT = '.pdf,.md,.markdown,.txt,.csv,.json,.docx,.pptx,.png,.jpg,.jpeg,.webp';
