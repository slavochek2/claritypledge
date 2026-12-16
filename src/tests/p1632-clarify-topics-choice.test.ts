/**
 * P1632 decision 28: a topic the Mirror offered is always drafted when picked (the model is told the owner chose it, and a refusal of it is not passed on);
 * a topic the model rates as having no disagreement is not offered; and the model says whether more topics exist, so "Show 5 more" is offered only then
 * (a "no more" answer marks the set exhausted through _clarify_topics_no_more).
 */
import { describe, it, expect } from 'vitest';
import { handleClarifyDraft, type ClarifyDeps } from '../../supabase/functions/clarify-draft/handler';
import { buildClarifyRequest, clarifyStub, parseClarifyResponse, parseTopicsMoreResponse, topicsOf, type ClarifyRun } from '../../supabase/functions/clarify-draft/clarify-model';

const OWNER = '11111111-1111-4111-8111-111111111111';
const DRAFT = '22222222-2222-4222-8222-222222222222';
const SET = '77777777-7777-4777-8777-777777777777';
const TOKEN = '66666666-6666-4666-8666-666666666666';
const R = ['a1', 'a2', 'a3'];

const base = (over: Partial<ClarifyRun> = {}): ClarifyRun => ({
  status: 'run', draft_id: DRAFT, run_token: TOKEN, owner_id: OWNER, reserved_usd: 0.27, owner_instruction: null,
  source_message: { id: R[1]!, text: 'second', is_pressed: true, pressed_author: 'other' }, thread: [],
  surrounding_chat: [{ id: R[0]!, text: 'first' }, { id: R[1]!, text: 'second' }, { id: R[2]!, text: 'third' }], already_drafted: [], scope: 'chat', want_topics: true, ...over,
});
const pick = (): ClarifyRun => base({ want_topics: undefined, scope: 'topic', rows_kind: 'text', focus_ids: [R[1]!], picked_topic: { label: 'hiring a designer', quote: null } });
const more = (): ClarifyRun => base({ want_topics: undefined, scope: 'topics_more', rows_kind: 'text', set_id: SET, draft_id: SET, shown_topics: [{ label: 'a', row_ids: [R[0]!] }] });
const gem = (obj: unknown) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(obj) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } });
const REFUSE = gem({ decision: 'refuse', suggestions: ['No clear disagreement here'], topics: [] });
const DRAFTED = (extra: Record<string, unknown> = {}) => gem({ decision: 'draft', point: { statement: 'A claim', side_a: { row_ids: [R[1]] }, side_b: { row_ids: [] } }, topics: [{ label: 'a topic', row_ids: [R[1]], drafted: true }], ...extra });

type Call = { name: string; args: Record<string, unknown> };
function deps(calls: Call[], begin: unknown, body: unknown, over: Partial<ClarifyDeps> = {}): ClarifyDeps {
  return {
    cors: {}, envReady: true, enabled: true, authUser: async (t) => (t === 'good' ? OWNER : null), hasTerms: async () => true,
    loadDraft: async (id) => (id === DRAFT ? { owner_id: OWNER } : null), loadTopicSet: async (id) => (id === SET ? { owner_id: OWNER } : null),
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === '_clarify_begin_run' || name === '_clarify_more_begin') return { data: begin, error: null };
      if (name === '_clarify_complete_run') return { data: { status: 'done' }, error: null };
      if (name === '_clarify_more_complete') return { data: { status: 'done', added: 2 }, error: null };
      return { data: true, error: null };
    },
    callModel: async () => ({ status: 200, body }), ...over,
  } as ClarifyDeps;
}
const call = async (d: ClarifyDeps, body: unknown) => {
  const res = await handleClarifyDraft(new Request('https://x.test/clarify-draft', { method: 'POST', headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), d);
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};
const names = (c: Call[]) => c.map((x) => x.name);

describe('a picked topic is always drafted', () => {
  it('the request tells the model the owner chose it', () => {
    const text = buildClarifyRequest(pick(), { system: 'sys' })!.request.contents[0]!.parts[0]!.text;
    expect(text.slice(0, text.indexOf('\n'))).toMatch(/owner chose/i);
  });
  it('a refusal of a picked topic is not passed on: the run fails (retryable), nothing refused is stored', async () => {
    const calls: Call[] = [];
    const r = await call(deps(calls, pick(), REFUSE), { draft_id: DRAFT });
    expect(r.status).toBe(502);
    expect(names(calls)).toContain('_clarify_fail');
    expect(calls.find((c) => c.name === '_clarify_complete_run')).toBeUndefined();
  });
  it('CONTROL: a press the model refuses is still stored as a refusal; a picked topic that drafts is stored', async () => {
    const press: Call[] = [];
    expect((await call(deps(press, base(), REFUSE), { draft_id: DRAFT })).status).toBe(200);
    expect((press.find((c) => c.name === '_clarify_complete_run')!.args.p_result as { decision: string }).decision).toBe('refuse');
    const picked: Call[] = [];
    expect((await call(deps(picked, pick(), DRAFTED()), { draft_id: DRAFT })).status).toBe(200);
    expect(names(picked)).toContain('_clarify_complete_run');
  });
});

describe('a picked guess for a point is always drafted (decision 29)', () => {
  const pickedPoint = (): ClarifyRun => base({ scope: 'chat', want_topics: undefined, picked: true, owner_instruction: 'Why I want to decide this myself' });
  const seqModel = (...bodies: unknown[]) => { const seen: string[] = []; const callModel: ClarifyDeps['callModel'] = async (req) => { seen.push(JSON.stringify(req)); return { status: 200, body: bodies[Math.min(seen.length - 1, bodies.length - 1)] as never }; }; return { seen, callModel }; };
  it('a refusal after a pick gets one firmer retry; the point it then drafts is stored, both calls charged', async () => {
    const calls: Call[] = [];
    const m = seqModel(REFUSE, DRAFTED());
    const r = await call(deps(calls, pickedPoint(), null, { callModel: m.callModel }), { draft_id: DRAFT });
    expect(r.status).toBe(200);
    expect(m.seen).toHaveLength(2);
    expect(m.seen[1]).toMatch(/do not refuse/);
    expect(m.seen[0]).not.toMatch(/do not refuse/);
    const done = calls.find((c) => c.name === '_clarify_complete_run')!.args;
    expect((done.p_result as { decision: string }).decision).toBe('draft');
    expect(done.p_usd as number).toBeGreaterThan(0.0001);
  });
  it('two refusals after a pick are a failure with Retry, never the refusal', async () => {
    const calls: Call[] = [];
    const m = seqModel(REFUSE, REFUSE);
    const r = await call(deps(calls, pickedPoint(), null, { callModel: m.callModel }), { draft_id: DRAFT });
    expect(r.status).toBe(502);
    expect(m.seen).toHaveLength(2);
    expect(names(calls)).toContain('_clarify_fail');
    expect(calls.find((c) => c.name === '_clarify_complete_run')).toBeUndefined();
  });
  it('no room left for the retry: a failure, not the refusal', async () => {
    const calls: Call[] = [];
    const m = seqModel(REFUSE, DRAFTED());
    const r = await call(deps(calls, pickedPoint(), null, { callModel: m.callModel, startedAt: 0, now: () => 10 * 60_000 }), { draft_id: DRAFT });
    expect(r.status).toBe(502);
    expect(m.seen).toHaveLength(1);
    expect(calls.find((c) => c.name === '_clarify_complete_run')).toBeUndefined();
  });
  it('CONTROL: a press the model refuses (no pick) is still stored as a refusal, with one call', async () => {
    const calls: Call[] = [];
    const m = seqModel(REFUSE, DRAFTED());
    expect((await call(deps(calls, base(), null, { callModel: m.callModel }), { draft_id: DRAFT })).status).toBe(200);
    expect(m.seen).toHaveLength(1);
  });
});

describe('topics the model rates as having no disagreement are not offered', () => {
  it('topicsOf drops disagreement:false and keeps true or absent (CONTROL)', () => {
    const t = topicsOf([{ label: 'keep', disagreement: true }, { label: 'drop', disagreement: false }, { label: 'old shape' }]);
    expect(t.map((x) => x.label)).toEqual(['keep', 'old shape']);
  });
});

describe('more_topics says whether "Show 5 more" has anything to offer', () => {
  it('the parser carries it: true, false, or null when the model did not say', () => {
    const p = (more_topics?: unknown) => parseClarifyResponse(DRAFTED(more_topics === undefined ? {} : { more_topics }));
    expect(p(true)).toMatchObject({ ok: true, moreTopics: true });
    expect(p(false)).toMatchObject({ ok: true, moreTopics: false });
    expect(p()).toMatchObject({ ok: true, moreTopics: null });
    expect(parseTopicsMoreResponse(gem({ topics: [], more_topics: false }))).toMatchObject({ ok: true, moreTopics: false });
  });
  it('a press with more_topics false marks its set exhausted; true or missing does not', async () => {
    const no: Call[] = [];
    await call(deps(no, base(), DRAFTED({ more_topics: false })), { draft_id: DRAFT });
    expect(no.find((c) => c.name === '_clarify_topics_no_more')?.args).toEqual({ p_id: DRAFT });
    for (const extra of [{ more_topics: true }, {}]) {
      const calls: Call[] = [];
      await call(deps(calls, base(), DRAFTED(extra)), { draft_id: DRAFT });
      expect(names(calls)).not.toContain('_clarify_topics_no_more');
    }
  });
  it('a "Show 5 more" with more_topics false marks the set exhausted after storing; true does not', async () => {
    const topics = [{ label: 'new one', row_ids: [R[0]] }];
    const no: Call[] = [];
    await call(deps(no, more(), gem({ topics, more_topics: false })), { topic_set_id: SET });
    expect(names(no).slice(-2)).toEqual(['_clarify_more_complete', '_clarify_topics_no_more']);
    expect(no.find((c) => c.name === '_clarify_topics_no_more')!.args).toEqual({ p_id: SET });
    const yes: Call[] = [];
    await call(deps(yes, more(), gem({ topics, more_topics: true })), { topic_set_id: SET });
    expect(names(yes)).not.toContain('_clarify_topics_no_more');
  });
  it('a failure of that mark never fails the answer', async () => {
    const calls: Call[] = [];
    const d = deps(calls, base(), DRAFTED({ more_topics: false }));
    const rpc = d.rpc;
    d.rpc = async (name, args) => (name === '_clarify_topics_no_more' ? { data: null, error: { code: 'XX000' } } : rpc(name, args)) as never;
    expect((await call(d, { draft_id: DRAFT })).status).toBe(200);
  });
  it('the stub says false for a short list and true for five topics', async () => {
    const ask = async (text: string) => (await clarifyStub()(buildClarifyRequest(base({ source_message: { id: R[1]!, text, is_pressed: true } }), { system: 'sys' })!.request)).body;
    const few = parseClarifyResponse(await ask('STUB-TOPICS | one | two'));
    expect(few).toMatchObject({ ok: true, moreTopics: false });
    const five = parseClarifyResponse(await ask('STUB-TOPICS | one | two | three | four | five'));
    expect(five).toMatchObject({ ok: true, moreTopics: true });
  });
});

describe('the owner-wrote-it rule is in the prompt with its worked example', () => {
  it('the generated prompt says an owner-pressed statement is the owner\'s claim, never the other side\'s, and carries the move-out example', async () => {
    const { CLARIFY_SYSTEM_PROMPT: p } = await import('../../supabase/functions/clarify-draft/clarify-prompt.generated');
    expect(p).toContain('the statement is the owner\'s own claim, never the other side\'s');
    expect(p).toContain('I won\'t help organise moving your things');
    expect(p).toContain('the owner\'s refusal');
    expect(p).toContain('the author of the pressed message would agree with it'); // CONTROL: the older rule is still there
  });
});
