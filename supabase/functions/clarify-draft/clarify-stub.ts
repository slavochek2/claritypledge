/**
 * P1631/P1733: the deterministic stand-in for the model, honoured only by index.ts under the canvas stub gates (non-prod project AND header token).
 * Split out of clarify-model.ts (file size); clarify-model.ts re-exports clarifyStub.
 */

import type { ClarifyCaller, PayloadRow } from './clarify-model.ts';
import type { ModelTopic } from './clarify-parse.ts';

const geminiShaped = (obj: unknown) => ({
  candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(obj) }] } }],
  usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 500 },
});

/**
 * Deterministic stand-in. It reads the same data block the real model would:
 *   - a pressed row containing STUB-REFUSE (and no owner_instruction) refuses with three suggestions;
 *   - STUB-BADIDS cites an id that was never sent; STUB-LONG answers a statement of 301 characters; STUB-JUNK answers text that is not JSON;
 *   - otherwise a draft whose statement is the pressed row's first 200 characters, citing the pressed row on side a and the newest other row on side b.
 *   P1733, topics (STUB-TOPICS): a row containing STUB-TOPICS is split on " | "; every segment without "STUB-" is one topic resting on that row,
 *   labelled "<segment> #stub" (the server strips the '#'), quoting the segment's first 40 characters. A segment starting "LONGLABEL" gets a
 *   label over 80 characters. One topic citing an id never sent is always added. Segments starting "more:" are listed only by "Show 5 more",
 *   which lists every segment again (the server drops the ones already shown, so a second "Show 5 more" finds nothing new).
 *   The first topic of the pressed row (else the newest row) is marked drafted. A press asks for topics; a pick and a refine do not.
 *   A picked topic whose label contains "refuse-me" is refused; any other pick drafts its quote (else its label).
 */
export function clarifyStub(): ClarifyCaller {
  return async (request) => {
    const block = request.contents[0]?.parts[0]?.text ?? '';
    const json = block.slice(block.indexOf('\n') + 1);
    let payload: StubPayload;
    try { payload = JSON.parse(json); } catch { return { status: 200, body: geminiShaped({ decision: 'refuse', suggestions: [] }) }; }
    // P1632 decision 26: a guess request carries `target` and `context`
    if (payload.target && payload.context) return { status: 200, body: stubGuess(payload.target, payload.context) };
    // P1632: a story request carries owner_lines instead of transcript_rows
    if (Array.isArray(payload.owner_lines)) return { status: 200, body: stubStory(payload.owner_lines, payload.owner_instruction, payload.owner_topic) };
    const rows = payload.transcript_rows ?? [];
    if (payload.scope === 'topics_more') return { status: 200, body: geminiShaped(withMore({ topics: stubTopics(rows, undefined, true) })) };
    const pressed = rows.find((r) => r.is_pressed) ?? rows[rows.length - 1];
    const text = pressed?.text ?? '';
    const topics = payload.want_topics === true ? stubTopics(rows, pressed, false, payload.want_reasons === true) : undefined;
    if (text.includes('STUB-JUNK')) return { status: 200, body: stubJunk() };
    const picked = payload.scope === 'topic' ? payload.picked_topic ?? null : null;
    if (picked ? picked.label.includes('refuse-me') : text.includes('STUB-REFUSE') && !payload.owner_instruction) return { status: 200, body: stubRefusal(topics) };
    return { status: 200, body: stubDraft(rows, pressed, payload.owner_instruction, topics, picked) };
  };
}

type StubPayload = {
  owner_instruction: string | null;
  transcript_rows: Array<PayloadRow>;
  scope?: string;
  want_topics?: boolean;
  want_reasons?: boolean;
  picked_topic?: { label: string; quote: string | null } | null;
  owner_lines?: Array<{ id: string; text: string }>;
  owner_topic?: string | null;
  target?: 'story' | 'point';
  context?: StubGuessContext;
};

type StubGuessContext = {
  point?: { text: string } | null; story?: { text: string } | null; doc?: { title: string } | null;
  rows?: Array<{ id: string; text: string; who: string }>; owner_lines?: Array<{ text: string }>;
};

const STUB_BAD_ID = '00000000-0000-4000-8000-000000000000';

/**
 * P1632, found reasons (STUB-REASON): when a press asks for reasons (`want_reasons`), every topic lists the rows containing STUB-REASON (at most 8,
 * in order; an empty list when there are none), as the real model lists the rows that hold the speaker's own reason. Rows with STUB-REASON and no
 * STUB-TOPICS row give one topic resting on the first of them ("a reason and no claim"), as the adapter says; it is drafted only by a press that
 * also says STUB-REFUSE. The server keeps only the owner's lines among them.
 */
function stubTopics(rows: PayloadRow[], pressed: PayloadRow | undefined, includeMore: boolean, wantReasons = false): ModelTopic[] {
  const out: ModelTopic[] = [];
  const reasons = wantReasons ? rows.filter((r) => r.text.includes('STUB-REASON')).slice(0, 8).map((r) => r.id) : undefined;
  for (const r of rows) {
    if (!r.text.includes('STUB-TOPICS')) continue;
    for (const seg of r.text.split(' | ').map((s) => s.trim())) {
      if (!seg || seg.includes('STUB-') || (seg.startsWith('more:') && !includeMore)) continue;
      const label = seg.startsWith('LONGLABEL') ? `${seg} ${'x'.repeat(100)}` : `${seg} #stub`;
      out.push({ label, row_ids: [r.id], quote: seg.slice(0, 40), drafted: false, ...(reasons ? { reason_row_ids: reasons } : {}) });
    }
  }
  if (out.length === 0 && reasons && reasons.length > 0) {
    out.push({ label: 'What happened #stub', row_ids: [reasons[0] as string], quote: null, drafted: false, reason_row_ids: reasons });
  }
  if (out.length === 0) return out;
  out.push({ label: 'Cites nothing that was sent', row_ids: [STUB_BAD_ID], quote: null, drafted: false, ...(reasons ? { reason_row_ids: [] } : {}) });
  const anchor = pressed ?? rows[rows.length - 1];
  const drafted = includeMore ? undefined : out.find((t) => t.row_ids[0] === anchor?.id);
  if (drafted) drafted.drafted = true;
  return out;
}

const cleanStub = (s: string) => Array.from(s.replace(/STUB-[A-Z]+/g, '').replace(/\s+/g, ' ').trim()).slice(0, 200).join('');

/**
 * P1632, a story (the request carries `owner_lines`, `owner_instruction`, `owner_topic`, `previous_story`; no transcript rows). It reads the same data block:
 *   - STUB-JUNK in a line or the instruction answers text that is not JSON; STUB-ASK answers "ask" for a typed answer only (after a picked
 *     intention the real model is told not to ask and does not); STUB-UNCITED answers a sentence that cites nothing; STUB-BADIDS answers a
 *     sentence citing a line that was never sent;
 *   - otherwise one sentence per owner line (the first five, STUB- markers removed, cut to 200 characters), each citing its own line, and one more
 *     citing "instruction" when the owner corrected the draft. With no line left with words: a picked intention gets one sentence citing
 *     "topic" that does not copy it (2026-12-07, a tapped guess always drafts); otherwise "ask".
 */
function stubStory(lines: Array<{ id: string; text: string }>, instruction: string | null | undefined, topic?: string | null) {
  const all = `${lines.map((l) => l.text).join('\n')}\n${instruction ?? ''}\n${topic ?? ''}`;
  if (all.includes('STUB-JUNK')) return stubJunk();
  if (all.includes('STUB-ASK') && !topic) return geminiShaped({ decision: 'ask', sentences: null });
  if (all.includes('STUB-UNCITED')) return geminiShaped({ decision: 'story', sentences: [{ text: 'I saw it myself.', line_ids: [] }] });
  if (all.includes('STUB-BADIDS')) return geminiShaped({ decision: 'story', sentences: [{ text: 'I saw it myself.', line_ids: [STUB_BAD_ID] }] });
  // decision 30: a picked intention is the topic, never the text: the stub tells the owner's lines and cites the topic only beside them
  const sentences = lines.slice(0, 5).flatMap((l) => (cleanStub(l.text) ? [{ text: cleanStub(l.text), line_ids: [l.id] }] : []));
  if (instruction && cleanStub(instruction)) sentences.push({ text: cleanStub(instruction), line_ids: ['instruction'] });
  if (sentences.length === 0 && topic && cleanStub(topic)) sentences.push({ text: 'That is why this point matters to me.', line_ids: ['topic'] });
  return geminiShaped(sentences.length > 0 ? { decision: 'story', sentences } : { decision: 'ask', sentences: null });
}

/**
 * P1632 decision 26, a guess run (the request carries `target` and `context`). It reads the same data block:
 *   - no point, story, doc, row or owner line at all: "ask";
 *   - STUB-GUESS-ASK anywhere in the context: "ask" (STUB-ASK steers the story step only, so one message can drive both); STUB-JUNK: text that is not JSON; STUB-DRAFT: "draft";
 *   - STUB-MANY: five guesses (the edge function keeps three); STUB-LONG: a first guess of 400 characters;
 *   - STUB-QUOTE: the first guess copies the first "other" row word for word (the check must drop it), then one clean guess;
 *   - otherwise three different short intentions, none drawn from another person's row.
 */
function stubGuess(target: 'story' | 'point', c: StubGuessContext) {
  const rows = c.rows ?? [];
  const all = [c.point?.text, c.story?.text, c.doc?.title, ...rows.map((r) => r.text), ...(c.owner_lines ?? []).map((l) => l.text)].filter((x): x is string => typeof x === 'string');
  if (all.length === 0) return geminiShaped({ decision: 'ask', guesses: null });
  const text = all.join('\n');
  if (text.includes('STUB-JUNK')) return stubJunk();
  if (text.includes('STUB-GUESS-ASK')) return geminiShaped({ decision: 'ask', guesses: null });
  if (text.includes('STUB-DRAFT')) return geminiShaped({ decision: 'draft', guesses: null });
  const what = target === 'story' ? 'what happened to me' : 'what I think about this';
  // decision 30: a guess is an intention, one short line
  const base = [`Why I came to this through ${what}`, 'Why it matters that someone close to me went through it', 'What stayed with me after I read about it'];
  if (text.includes('STUB-MANY')) return geminiShaped({ decision: 'guesses', guesses: [...base, 'Why it is a long story', 'Why it is hard to say'] });
  if (text.includes('STUB-LONG')) return geminiShaped({ decision: 'guesses', guesses: [`I think ${'x'.repeat(400)}`, base[1]] });
  const other = rows.find((r) => r.who === 'other');
  if (text.includes('STUB-QUOTE') && other) return geminiShaped({ decision: 'guesses', guesses: [cleanStub(other.text), base[0]] });
  return geminiShaped({ decision: 'guesses', guesses: base });
}

function stubJunk() {
  return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'not json at all' }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 10 } };
}

/** P1632 decision 28: the stub says more topics exist when the list is full (five real topics), as the adapter's rule reads. */
function withMore<T extends { topics: ModelTopic[] }>(o: T): T & { more_topics: boolean } {
  return { ...o, more_topics: o.topics.filter((t) => !t.row_ids.includes(STUB_BAD_ID)).length >= 5 };
}

function stubRefusal(topics?: ModelTopic[]) {
  return geminiShaped({ decision: 'refuse', refusal_reason: 'no disagreement', suggestions: ['Test what each side would give up', 'Test the timing', 'Test who decides'], point: null, ...(topics ? withMore({ topics }) : {}) });
}

/** A draft whose statement is the pressed row's first 200 characters (a pick: its quote, else its label), citing the pressed row on side a and the newest other row on side b. */
function stubDraft(rows: PayloadRow[], pressed: PayloadRow | undefined, instruction: string | null, topics?: ModelTopic[], picked?: { label: string; quote: string | null } | null) {
  const text = pressed?.text ?? '';
  const other = [...rows].reverse().find((r) => !r.is_pressed);
  // a press with topics drafts its drafted topic's quote, so each draft in a STUB-TOPICS test reads as its own topic
  const source = picked ? picked.quote ?? picked.label : topics?.find((t) => t.drafted)?.quote ?? text;
  const statement = text.includes('STUB-LONG') && !picked ? 'x'.repeat(301) : Array.from(source.replace(/STUB-[A-Z]+/g, '').trim() || 'A stub point').slice(0, 200).join('');
  const a = [pressed?.id].filter(Boolean) as string[];
  const b = text.includes('STUB-BADIDS') ? ['00000000-0000-4000-8000-000000000000'] : [other?.id].filter(Boolean) as string[];
  return geminiShaped({
    decision: 'draft', refusal_reason: null, suggestions: null,
    point: { statement, type: 'stance', side_a: { commits_to: 'x', inference: 'y', row_ids: a }, side_b: { commits_to: 'x', inference: 'y', row_ids: b, from_owner_context: false },
             agree_commits_you_to: 'x', disagree_commits_you_to: 'y', topic_link: 'z', said_or_beyond: 'restates what was said' },
    // an instruction asking for "another" point is a new draft; any other instruction refines the latest
    target: instruction ? (/another/i.test(instruction) ? 'new' : 'latest') : null,
    grounding_note: 'stub', injection_found: null,
    ...(topics ? withMore({ topics }) : {}),
  });
}
