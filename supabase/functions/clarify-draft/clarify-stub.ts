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
    const rows = payload.transcript_rows ?? [];
    if (payload.scope === 'topics_more') return { status: 200, body: geminiShaped({ topics: stubTopics(rows, undefined, true) }) };
    const pressed = rows.find((r) => r.is_pressed) ?? rows[rows.length - 1];
    const text = pressed?.text ?? '';
    const topics = payload.want_topics === true ? stubTopics(rows, pressed, false) : undefined;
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
  picked_topic?: { label: string; quote: string | null } | null;
};

const STUB_BAD_ID = '00000000-0000-4000-8000-000000000000';

function stubTopics(rows: PayloadRow[], pressed: PayloadRow | undefined, includeMore: boolean): ModelTopic[] {
  const out: ModelTopic[] = [];
  for (const r of rows) {
    if (!r.text.includes('STUB-TOPICS')) continue;
    for (const seg of r.text.split(' | ').map((s) => s.trim())) {
      if (!seg || seg.includes('STUB-') || (seg.startsWith('more:') && !includeMore)) continue;
      const label = seg.startsWith('LONGLABEL') ? `${seg} ${'x'.repeat(100)}` : `${seg} #stub`;
      out.push({ label, row_ids: [r.id], quote: seg.slice(0, 40), drafted: false });
    }
  }
  if (out.length === 0) return out;
  out.push({ label: 'Cites nothing that was sent', row_ids: [STUB_BAD_ID], quote: null, drafted: false });
  const anchor = pressed ?? rows[rows.length - 1];
  const drafted = includeMore ? undefined : out.find((t) => t.row_ids[0] === anchor?.id);
  if (drafted) drafted.drafted = true;
  return out;
}

function stubJunk() {
  return { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'not json at all' }] } }], usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 10 } };
}

function stubRefusal(topics?: ModelTopic[]) {
  return geminiShaped({ decision: 'refuse', refusal_reason: 'no disagreement', suggestions: ['Test what each side would give up', 'Test the timing', 'Test who decides'], point: null, ...(topics ? { topics } : {}) });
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
    ...(topics ? { topics } : {}),
  });
}
