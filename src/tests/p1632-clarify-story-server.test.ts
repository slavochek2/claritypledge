/**
 * P1632: the story half of the clarify-draft edge function, offline. A story run (good path, ask, uncited, every failure), the press that runs one story
 * right after it, found reasons in a press, and a file run. Each refusal sits next to the same thing succeeding (the control).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { handleClarifyDraft, type ClarifyDeps } from '../../supabase/functions/clarify-draft/handler';
import { clarifyStub, type ClarifyRun } from '../../supabase/functions/clarify-draft/clarify-model';

const OWNER = '11111111-1111-4111-8111-111111111111';
const PRESS = '22222222-2222-4222-8222-222222222222';
const STORY = '55555555-5555-4555-8555-555555555555';
const TOKEN = '66666666-6666-4666-8666-666666666666';
const TOKEN2 = '88888888-8888-4888-8888-888888888888';
const [L1, L2] = ['a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002'];
const SECRET = 'I lost my job in March';

type Obj = Record<string, unknown>;
type Call = { name: string; args: Obj };

const storyBegin = (over: Obj = {}): Obj => ({
  status: 'run', kind: 'story', draft_id: STORY, run_token: TOKEN2, owner_id: OWNER, reserved_usd: 0.27,
  owner_lines: [{ id: L1, text: SECRET }, { id: L2, text: 'I was scared' }], owner_instruction: null, previous_story: null, ...over,
});
const pressBegin = (over: Partial<ClarifyRun> = {}): ClarifyRun => ({
  status: 'run', draft_id: PRESS, run_token: TOKEN, owner_id: OWNER, reserved_usd: 0.27, owner_instruction: null,
  source_message: { id: L1, text: 'STUB-REFUSE STUB-REASON lost my job', is_pressed: true, pressed_author: 'owner' },
  thread: [], surrounding_chat: [], already_drafted: [], scope: 'chat', want_topics: true, want_reasons: true, ...over,
});

/** begins: what _clarify_begin_run answers for each draft id; completes: what _clarify_complete_run answers (a function of the draft id). */
function rig(opts: { begins?: Record<string, unknown[]>; complete?: (args: Obj) => { data: unknown; error: { code?: string } | null }; model?: ClarifyDeps['callModel']; over?: Partial<ClarifyDeps> } = {}) {
  const calls: Call[] = [];
  const left = Object.fromEntries(Object.entries(opts.begins ?? {}).map(([k, v]) => [k, [...v]]));
  const modelCalls: unknown[] = [];
  const stub = clarifyStub();
  const d: ClarifyDeps = {
    cors: {}, envReady: true, enabled: true,
    authUser: async (t) => (t === 'good' ? OWNER : null),
    hasTerms: async () => true,
    loadDraft: async (id) => ({ owner_id: id === PRESS || id === STORY ? OWNER : 'x' }),
    loadTopicSet: async () => null,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === '_clarify_begin_run') return { data: left[args.p_draft as string]?.shift() ?? { status: 'gone' }, error: null };
      if (name === '_clarify_complete_run') return opts.complete ? opts.complete(args) : { data: { status: 'done' }, error: null };
      return { data: true, error: null };
    },
    callModel: opts.model ?? (async (req, s) => { modelCalls.push(req); return await stub(req, s); }),
    sleep: async () => {}, random: () => 0.5,
    ...opts.over,
  };
  return { d, calls, modelCalls };
}
const post = (id: string) => new Request('https://x.test/clarify-draft', { method: 'POST', headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json' }, body: JSON.stringify({ draft_id: id }) });
const go = async (d: ClarifyDeps, id: string) => { const r = await handleClarifyDraft(post(id), d); return { status: r.status, body: await r.json() as Obj }; };
const names = (c: Call[]) => c.map((x) => x.name);
const of = (c: Call[], name: string) => c.filter((x) => x.name === name);
const withLines = (...texts: string[]) => storyBegin({ owner_lines: texts.map((text, i) => ({ id: `a1000000-0000-4000-8000-00000000000${i + 1}`, text })) });
const failOf = (c: Call[]) => of(c, '_clarify_fail')[0]?.args;

afterEach(() => vi.restoreAllMocks());

describe('a story run', () => {
  it('stores the story with the lines it cites, and answers done (CONTROL for every refusal below)', async () => {
    const { d, calls, modelCalls } = rig({ begins: { [STORY]: [storyBegin()] } });
    const r = await go(d, STORY);
    expect(r).toEqual({ status: 200, body: { state: 'done', draft_id: STORY } });
    const done = of(calls, '_clarify_complete_run')[0]!.args;
    expect(done.p_result).toEqual({ decision: 'story', text: `${SECRET} I was scared`, cited: [L1, L2] });
    expect(done).toMatchObject({ p_draft: STORY, p_run: TOKEN2, p_topics: null, p_kept: null });
    expect(done.p_usd as number).toBeLessThan(0.27); // the stub's real usage, not the reservation
    expect(of(calls, '_clarify_fail')).toHaveLength(0);
    expect(modelCalls).toHaveLength(1);
  });

  it('sends the model only the owner lines, the correction and the previous story (no chat rows, no topics)', async () => {
    const { d, modelCalls } = rig({ begins: { [STORY]: [storyBegin({ owner_instruction: 'shorter', previous_story: 'old story' })] } });
    await go(d, STORY);
    const text = (modelCalls[0] as { contents: Array<{ parts: Array<{ text: string }> }> }).contents[0]!.parts[0]!.text;
    const data = JSON.parse(text.slice(text.indexOf('\n') + 1)) as Obj;
    // decision 30 added two keys, both null unless the owner tapped a guess: the intention and the owner's linked point with their vote
    expect(Object.keys(data).sort()).toEqual(['owner_instruction', 'owner_lines', 'owner_topic', 'point', 'previous_story']);
    expect(data).toMatchObject({ owner_instruction: 'shorter', previous_story: 'old story' });
  });

  it('a correction counts as an owner line: its sentence cites "instruction"', async () => {
    const { d, calls } = rig({ begins: { [STORY]: [storyBegin({ owner_instruction: 'It was my own fault too' })] } });
    await go(d, STORY);
    expect((of(calls, '_clarify_complete_run')[0]!.args.p_result as { cited: string[] }).cited).toContain('instruction');
  });

  it('the model says ask: stored as ask, answered refused with ask:true', async () => {
    const { d, calls } = rig({ begins: { [STORY]: [withLines('STUB-ASK nothing personal')] }, complete: () => ({ data: { status: 'refused', ask: true }, error: null }) });
    expect(await go(d, STORY)).toEqual({ status: 200, body: { state: 'refused', draft_id: STORY, ask: true } });
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toEqual({ decision: 'ask' });
    expect(of(calls, '_clarify_fail')).toHaveLength(0);
  });

  it.each([['STUB-UNCITED (a sentence cites nothing)', 'STUB-UNCITED x'], ['STUB-BADIDS (a line that was never sent)', 'STUB-BADIDS x']])('%s ends as ask, charged what it cost, not as a failure', async (_n, line) => {
    const { d, calls } = rig({ begins: { [STORY]: [withLines(line)] }, complete: () => ({ data: { status: 'refused', ask: true }, error: null }) });
    const r = await go(d, STORY);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ state: 'refused', ask: true });
    const done = of(calls, '_clarify_complete_run')[0]!.args;
    expect(done.p_result).toEqual({ decision: 'ask' });
    expect(done.p_usd as number).toBeLessThan(0.27);
    expect(of(calls, '_clarify_fail')).toHaveLength(0);
  });

  it('text that is not JSON is a failure charged what it cost: failed BAD_OUTPUT, nothing stored', async () => {
    const { d, calls } = rig({ begins: { [STORY]: [withLines('STUB-JUNK')] } });
    const r = await go(d, STORY);
    expect(r).toEqual({ status: 502, body: { state: 'failed', draft_id: STORY, code: 'BAD_OUTPUT' } });
    expect(failOf(calls)).toMatchObject({ p_draft: STORY, p_code: 'bad_output', p_run: TOKEN2 });
    expect(failOf(calls)!.p_usd as number).toBeLessThan(0.27);
    expect(of(calls, '_clarify_complete_run')).toHaveLength(0);
  });

  it('the provider answers 429: capped, the unspent reservation released (a refused request costs nothing)', async () => {
    const { d, calls } = rig({ begins: { [STORY]: [storyBegin()] }, model: async () => ({ status: 429, body: null }) });
    expect(await go(d, STORY)).toEqual({ status: 429, body: { state: 'capped', draft_id: STORY, code: 'CAPPED' } });
    expect(failOf(calls)).toMatchObject({ p_code: 'cap', p_usd: 0, p_run: TOKEN2 });
  });

  it.each([[500, 'http_500'], [0, 'network']])('a %i from the provider may have run: the whole reservation is charged', async (status, code) => {
    const { d, calls } = rig({ begins: { [STORY]: [storyBegin()] }, model: async () => ({ status, body: null }) });
    expect(await go(d, STORY)).toEqual({ status: 502, body: { state: 'failed', draft_id: STORY, code: 'MODEL_ERROR' } });
    expect(failOf(calls)).toMatchObject({ p_code: code, p_usd: 0.27 });
  });

  it('a model call that throws is charged in full', async () => {
    const { d, calls } = rig({ begins: { [STORY]: [storyBegin()] }, model: async () => { throw new Error('boom'); } });
    expect((await go(d, STORY)).status).toBe(502);
    expect(failOf(calls)).toMatchObject({ p_code: 'error', p_usd: 0.27 });
  });

  it('owner lines too large for the model: 422 TOO_LARGE, nothing sent, the reservation released', async () => {
    const { d, calls, modelCalls } = rig({ begins: { [STORY]: [withLines('x'.repeat(260_000))] } });
    expect(await go(d, STORY)).toEqual({ status: 422, body: { state: 'failed', draft_id: STORY, code: 'TOO_LARGE' } });
    expect(failOf(calls)).toMatchObject({ p_code: 'too_large', p_usd: null });
    expect(modelCalls).toHaveLength(0);
  });

  it('the store says gone (the draft was deleted meanwhile): 409 and no fail record; the SQL settled the spend', async () => {
    const { d, calls } = rig({ begins: { [STORY]: [storyBegin()] }, complete: () => ({ data: { status: 'gone' }, error: null }) });
    expect((await go(d, STORY)).status).toBe(409);
    expect(of(calls, '_clarify_fail')).toHaveLength(0);
  });

  it('the store says failed or errors: failed, and an error charges the run', async () => {
    const a = rig({ begins: { [STORY]: [storyBegin()] }, complete: () => ({ data: { status: 'failed', code: 'bad_output' }, error: null }) });
    expect(await go(a.d, STORY)).toEqual({ status: 502, body: { state: 'failed', draft_id: STORY, code: 'BAD_OUTPUT' } });
    const b = rig({ begins: { [STORY]: [storyBegin()] }, complete: () => ({ data: null, error: { code: '40001' } }) });
    expect((await go(b.d, STORY)).status).toBe(502);
    expect(failOf(b.calls)).toMatchObject({ p_code: 'complete', p_run: TOKEN2 });
    expect(failOf(b.calls)!.p_usd as number).toBeLessThan(0.27);
  });

  it.each([
    [{ status: 'gone' }, 409, 'GONE'], [{ status: 'busy' }, 202, undefined], [{ status: 'capped' }, 429, undefined],
    [{ status: 'done' }, 200, undefined], [{ status: 'refused' }, 200, undefined], [{ status: 'failed' }, 502, undefined],
  ])('begin %j makes no model call', async (begin, status, code) => {
    const { d, modelCalls, calls } = rig({ begins: { [STORY]: [begin] } });
    const r = await go(d, STORY);
    expect(r.status).toBe(status);
    if (code) expect(r.body.code).toBe(code);
    expect(modelCalls).toHaveLength(0);
    expect(names(calls)).toEqual(['_clarify_begin_run']);
  });

  it('a story begin still locked after the retries answers running; one that clears runs (CONTROL)', async () => {
    const locked = { status: 'busy', reason: 'locked' };
    const a = rig({ begins: { [STORY]: [locked, locked, locked] } });
    expect((await go(a.d, STORY)).status).toBe(202);
    expect(of(a.calls, '_clarify_begin_run')).toHaveLength(3);
    const b = rig({ begins: { [STORY]: [locked, storyBegin()] } });
    expect((await go(b.d, STORY)).body.state).toBe('done');
  });

  it('logs no story text, line or correction', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await go(rig({ begins: { [STORY]: [storyBegin()] } }).d, STORY);
    await go(rig({ begins: { [STORY]: [storyBegin()] }, model: async () => ({ status: 500, body: null }) }).d, STORY);
    const all = JSON.stringify([...log.mock.calls, ...err.mock.calls]);
    expect(all).not.toContain(SECRET);
    expect(log.mock.calls.length + err.mock.calls.length).toBeGreaterThan(0); // the probe saw output at all
  });
});

describe('a press, then one story in the same invocation', () => {
  const plan = (over: Obj = {}) => ({ status: 'refused', found_point: false, found_story: true, next_draft_id: STORY, next_state: 'queued', ...over });
  const complete = (planned: Obj) => (args: Obj) => ({ data: args.p_draft === PRESS ? planned : { status: 'done' }, error: null });

  it('runs the queued story after the press: two model calls, press stored before the story begins', async () => {
    const { d, calls, modelCalls } = rig({ begins: { [PRESS]: [pressBegin()], [STORY]: [storyBegin()] }, complete: complete(plan()) });
    const r = await go(d, PRESS);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ state: 'refused', draft_id: PRESS, found_point: false, found_story: true, next_draft_id: STORY, next_state: 'done' });
    // decision 28: the press listed fewer than five topics, so the model says no more exist and the press's set is marked (its own call, by the press id)
    expect(names(calls)).toEqual(['_clarify_begin_run', '_clarify_complete_run', '_clarify_topics_no_more', '_clarify_begin_run', '_clarify_complete_run']);
    expect(calls.filter((c) => c.name !== '_clarify_topics_no_more').map((c) => c.args.p_draft)).toEqual([PRESS, PRESS, STORY, STORY]);
    expect(modelCalls).toHaveLength(2);
  });

  it('the story ends as a question: next_state refused, next_ask true', async () => {
    const { d } = rig({ begins: { [PRESS]: [pressBegin()], [STORY]: [withLines('STUB-ASK')] }, complete: (a) => ({ data: a.p_draft === PRESS ? plan() : { status: 'refused', ask: true }, error: null }) });
    expect((await go(d, PRESS)).body).toMatchObject({ state: 'refused', next_state: 'refused', next_ask: true });
  });

  it.each(['ticks', 'ask'])('next_state %s starts no run (CONTROL: queued does)', async (next_state) => {
    const { d, calls, modelCalls } = rig({ begins: { [PRESS]: [pressBegin()], [STORY]: [storyBegin()] }, complete: complete(plan({ next_state })) });
    const r = await go(d, PRESS);
    expect(r.body).toMatchObject({ state: 'refused', next_draft_id: STORY, next_state });
    expect(calls.filter((c) => c.args.p_draft === STORY)).toHaveLength(0);
    expect(modelCalls).toHaveLength(1);
  });

  it('a press with no story to run (the point first) makes no second begin', async () => {
    const { d, calls } = rig({ begins: { [PRESS]: [pressBegin()] }, complete: complete({ status: 'done', found_point: true, found_story: false }) });
    const r = await go(d, PRESS);
    expect(r.body).toEqual({ state: 'done', draft_id: PRESS, found_point: true, found_story: false });
    expect(of(calls, '_clarify_begin_run')).toHaveLength(1);
  });

  it('a story that fails leaves the press result in place: 200, next_state failed, the story run recorded failed', async () => {
    let n = 0;
    const model: ClarifyDeps['callModel'] = async (req, s) => (++n === 1 ? await clarifyStub()(req, s) : { status: 500, body: null });
    const { d, calls } = rig({ begins: { [PRESS]: [pressBegin()], [STORY]: [storyBegin()] }, complete: complete(plan()), model });
    const r = await go(d, PRESS);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ state: 'refused', draft_id: PRESS, next_draft_id: STORY, next_state: 'failed' });
    expect(of(calls, '_clarify_complete_run').filter((c) => c.args.p_draft === PRESS)).toHaveLength(1); // the press was stored, and not undone
    expect(failOf(calls)).toMatchObject({ p_draft: STORY, p_usd: 0.27 });
  });

  it.each([
    [{ status: 'capped' }, 'capped'], [{ status: 'gone' }, 'gone'], [{ status: 'busy' }, 'running'], [{ status: 'failed' }, 'failed'],
  ])('the story begin answers %j: the press stands, next_state %s, no model call for it', async (begin, state) => {
    const { d, modelCalls } = rig({ begins: { [PRESS]: [pressBegin()], [STORY]: [begin] }, complete: complete(plan()) });
    const r = await go(d, PRESS);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ state: 'refused', next_state: state });
    expect(modelCalls).toHaveLength(1);
  });

  it('the story begin errors or the rpc throws: the press stands (queued: the client re-reads the thread)', async () => {
    const a = rig({ begins: { [PRESS]: [pressBegin()] }, complete: complete(plan()) });
    const rpc = a.d.rpc;
    a.d.rpc = async (name, args) => (name === '_clarify_begin_run' && args.p_draft === STORY ? { data: null, error: { code: 'XX000' } } : await rpc(name, args));
    expect((await go(a.d, PRESS)).body).toMatchObject({ state: 'refused', next_state: 'queued' });
    const b = rig({ begins: { [PRESS]: [pressBegin()] }, complete: complete(plan()) });
    const rpc2 = b.d.rpc;
    b.d.rpc = async (name, args) => { if (name === '_clarify_begin_run' && args.p_draft === STORY) throw new Error('net'); return await rpc2(name, args); };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await go(b.d, PRESS);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ state: 'refused', next_state: 'failed' });
  });

  it('never more than one story: a story that names a next draft starts nothing, and a story run on its own chains nothing', async () => {
    const OTHER = '99999999-9999-4999-8999-999999999999';
    const chained = (a: Obj) => ({ data: a.p_draft === PRESS ? plan() : { status: 'done', next_draft_id: OTHER, next_state: 'queued' }, error: null });
    const a = rig({ begins: { [PRESS]: [pressBegin()], [STORY]: [storyBegin()], [OTHER]: [storyBegin({ draft_id: OTHER })] }, complete: chained });
    await go(a.d, PRESS);
    expect(a.calls.filter((c) => c.args.p_draft === OTHER)).toHaveLength(0);
    const b = rig({ begins: { [STORY]: [storyBegin()], [OTHER]: [storyBegin()] }, complete: chained });
    await go(b.d, STORY);
    expect(b.calls.filter((c) => c.args.p_draft === OTHER)).toHaveLength(0);
  });

  it('a queued draft that is not a story is released, not run', async () => {
    const { d, calls, modelCalls } = rig({ begins: { [PRESS]: [pressBegin()], [STORY]: [pressBegin({ draft_id: STORY, run_token: TOKEN2 })] }, complete: complete(plan()) });
    const r = await go(d, PRESS);
    expect(r.body).toMatchObject({ next_state: 'failed' });
    expect(failOf(calls)).toMatchObject({ p_draft: STORY, p_code: 'not_story', p_usd: null, p_run: TOKEN2 });
    expect(modelCalls).toHaveLength(1);
  });

  it('a press whose complete failed runs no story (the press is failed, nothing was planned)', async () => {
    const { d, calls } = rig({ begins: { [PRESS]: [pressBegin()], [STORY]: [storyBegin()] }, complete: () => ({ data: null, error: { code: '40001' } }) });
    expect((await go(d, PRESS)).status).toBe(502);
    expect(calls.filter((c) => c.args.p_draft === STORY)).toHaveLength(0);
  });

  it('a plan_error is logged as its code and does not fail the press', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { d } = rig({ begins: { [PRESS]: [pressBegin()] }, complete: complete({ status: 'done', plan_error: '23505' }) });
    expect((await go(d, PRESS)).body).toEqual({ state: 'done', draft_id: PRESS });
    expect(JSON.stringify(err.mock.calls)).toContain('23505');
  });
});

describe('reasons in a press (want_reasons)', () => {
  const rowsRun = (over: Partial<ClarifyRun> = {}) => pressBegin({
    source_message: { id: L2, text: 'STUB-TOPICS | pricing on Monday', is_pressed: true, pressed_author: 'other' },
    surrounding_chat: [{ id: L1, text: 'STUB-REASON I lost money last year' }], ...over,
  });
  const topicsOfCall = (calls: Call[]) => of(calls, '_clarify_complete_run')[0]!.args.p_topics as Array<Obj>;

  it('asks the model for reasons and sends its reason_row_ids on to the server', async () => {
    const { d, calls, modelCalls } = rig({ begins: { [PRESS]: [rowsRun()] } });
    await go(d, PRESS);
    const text = (modelCalls[0] as { contents: Array<{ parts: Array<{ text: string }> }> }).contents[0]!.parts[0]!.text;
    expect(JSON.parse(text.slice(text.indexOf('\n') + 1))).toMatchObject({ want_topics: true, want_reasons: true });
    const t = topicsOfCall(calls);
    expect(t.find((x) => x.label === 'pricing on Monday stub')).toMatchObject({ reason_row_ids: [L1] });
    expect(t.find((x) => x.label === 'Cites nothing that was sent')).toMatchObject({ reason_row_ids: [] });
  });

  it('a press that did not ask (an unverified account) sends no reasons (CONTROL)', async () => {
    const { d, calls, modelCalls } = rig({ begins: { [PRESS]: [rowsRun({ want_reasons: undefined })] } });
    await go(d, PRESS);
    const text = (modelCalls[0] as { contents: Array<{ parts: Array<{ text: string }> }> }).contents[0]!.parts[0]!.text;
    expect(text).not.toContain('want_reasons');
    expect(topicsOfCall(calls).every((x) => !('reason_row_ids' in x))).toBe(true);
  });

  it('a reason and no claim: one topic resting on the reason row, drafted as a refusal', async () => {
    const { d, calls } = rig({ begins: { [PRESS]: [pressBegin({ source_message: { id: L2, text: 'STUB-REFUSE hello', is_pressed: true }, surrounding_chat: [{ id: L1, text: 'STUB-REASON I lost money last year' }] })] } });
    await go(d, PRESS);
    expect(topicsOfCall(calls)).toEqual([expect.objectContaining({ row_ids: [L1], reason_row_ids: [L1] }), expect.objectContaining({ reason_row_ids: [] })]);
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toMatchObject({ decision: 'refuse' });
  });

  it('reason rows are capped at 8 and kept to the rows that were sent', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ id: `b1000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`, text: 'STUB-REASON why' }));
    const { d, calls } = rig({ begins: { [PRESS]: [rowsRun({ surrounding_chat: many })] } });
    await go(d, PRESS);
    const ids = topicsOfCall(calls).find((x) => x.label === 'pricing on Monday stub')!.reason_row_ids as string[];
    expect(ids).toHaveLength(8);
    expect(ids.every((i) => many.some((m) => m.id === i))).toBe(true);
  });
});

describe('the time left for the story after a press (edge wall clock 150 s: the story needs its 90 s call and 10 s of steps)', () => {
  const planned = (a: Obj) => ({ data: a.p_draft === PRESS ? { status: 'refused', found_story: true, next_draft_id: STORY, next_state: 'queued' } : { status: 'done' }, error: null });
  /** A press whose model call ends `elapsed` ms after the invocation began. */
  const timed = (elapsed: number) => {
    let t = 1_000_000;
    const stub = clarifyStub();
    const modelCalls: unknown[] = [];
    const r = rig({
      begins: { [PRESS]: [pressBegin()], [STORY]: [storyBegin()] }, complete: planned,
      model: async (req, s) => { modelCalls.push(req); const out = await stub(req, s); if (modelCalls.length === 1) t += elapsed; return out; },
      over: { now: () => t },
    });
    return { ...r, modelCalls };
  };

  it('50 s used: the story still runs (the boundary, CONTROL)', async () => {
    const { d, modelCalls } = timed(50_000);
    expect((await go(d, PRESS)).body).toMatchObject({ state: 'refused', next_state: 'done' });
    expect(modelCalls).toHaveLength(2);
  });
  it('50.001 s used: the story is left queued for the client, nothing begun for it, the press result intact', async () => {
    const { d, calls, modelCalls } = timed(50_001);
    const r = await go(d, PRESS);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ state: 'refused', draft_id: PRESS, next_draft_id: STORY, next_state: 'queued' });
    expect(calls.filter((c) => c.args.p_draft === STORY)).toHaveLength(0);
    expect(modelCalls).toHaveLength(1);
  });
  it('a press that took 100 s leaves it queued too', async () => {
    const { d, modelCalls } = timed(100_000);
    expect((await go(d, PRESS)).body).toMatchObject({ next_state: 'queued' });
    expect(modelCalls).toHaveLength(1);
  });
});

describe('a file run', () => {
  const fileRun = (over: Partial<ClarifyRun> = {}) => pressBegin({
    scope: 'chat', want_reasons: undefined,
    source_message: { id: L1, text: 'line one of the file', is_pressed: true },
    surrounding_chat: [{ id: L2, text: 'line two of the file' }],
    file_cut: { chars_read: 40, chars_total: 900, cut: true }, ...over,
  });

  it('reads the server-chosen lines as rows, tells the model nothing about the cut, stores like a press', async () => {
    const { d, calls, modelCalls } = rig({ begins: { [PRESS]: [fileRun()] } });
    const r = await go(d, PRESS);
    expect(r.status).toBe(200);
    const text = (modelCalls[0] as { contents: Array<{ parts: Array<{ text: string }> }> }).contents[0]!.parts[0]!.text;
    const rows = (JSON.parse(text.slice(text.indexOf('\n') + 1)) as { transcript_rows: Array<{ id: string }> }).transcript_rows.map((x) => x.id);
    expect(rows).toEqual([L2, L1]); // lines in the order the server sent them, the first line last as the pressed row
    expect(text).not.toContain('file_cut');
    expect(text).not.toContain('chars_total');
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_kept).toEqual([L2, L1]);
  });

  it('a file run is one model call and no story chain unless the plan queues one', async () => {
    const { d, modelCalls } = rig({ begins: { [PRESS]: [fileRun()] } });
    await go(d, PRESS);
    expect(modelCalls).toHaveLength(1);
  });
});

describe('a story run after a picked intention never asks (decision 30)', () => {
  const pick = (over: Obj = {}) => storyBegin({ owner_lines: [], owner_topic: 'Why I need her to confirm the pickup time', point: { text: 'She should confirm', owner_position: 'agree' }, ...over });
  const body = (o: unknown) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(o) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
  const ASK = body({ decision: 'ask', sentences: null });
  const STORY_OK = body({ decision: 'story', sentences: [{ text: 'I need her to confirm.', line_ids: ['topic'] }] });
  const seq = (...bodies: unknown[]) => { const seen: string[] = []; const model: ClarifyDeps['callModel'] = async (req) => { seen.push((req as { contents: Array<{ parts: Array<{ text: string }> }> }).contents[0]!.parts[0]!.text); return { status: 200, body: bodies[Math.min(seen.length - 1, bodies.length - 1)] as never }; }; return { model, seen }; };
  it('a model "ask" after a pick gets one firmer retry, and the story it then writes is stored (founder: a tap drafts at once)', async () => {
    const { model, seen } = seq(ASK, STORY_OK);
    const { d, calls } = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: 'Last week she came late.' }] })] }, model });
    await go(d, STORY);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatch(/do not answer "ask"/);
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toMatchObject({ decision: 'story' });
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_usd).toBeCloseTo(0.000106, 6); // both calls are charged
    expect(of(calls, '_clarify_fail')).toHaveLength(0);
  });
  it('a model that asks twice after a pick writes nothing: a failure the screen shows with Retry, never the open question', async () => {
    const { model, seen } = seq(ASK, ASK);
    const { d, calls } = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: 'Last week she came late.' }] })] }, model });
    const res = await go(d, STORY);
    expect(seen).toHaveLength(2);
    expect(res.status).toBe(502);
    expect(of(calls, '_clarify_complete_run')).toHaveLength(0);
    expect(of(calls, '_clarify_fail')).toHaveLength(1);
  });
  const UNCITED = body({ decision: 'story', sentences: [{ text: 'I need her to confirm.', line_ids: ['not-a-line'] }] });
  it('after a pick a story that cites a line it was not given gets one firmer retry; the story it then writes is stored', async () => {
    const { model, seen } = seq(UNCITED, STORY_OK);
    const { d, calls } = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: 'Last week she came late.' }] })] }, model });
    await go(d, STORY);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatch(/list the ids it rests on/);
    expect(seen[1]).toMatch(/"instruction"/);
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toMatchObject({ decision: 'story' });
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_usd).toBeCloseTo(0.000106, 6);
  });
  it('after a pick two uncited stories are a failure with Retry, never the open question', async () => {
    const { model, seen } = seq(UNCITED, UNCITED);
    const { d, calls } = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: 'Last week she came late.' }] })] }, model });
    const res = await go(d, STORY);
    expect(seen).toHaveLength(2);
    expect(res.status).toBe(502);
    expect(of(calls, '_clarify_complete_run')).toHaveLength(0);
    expect(of(calls, '_clarify_fail')).toHaveLength(1);
  });
  it('CONTROL: a typed answer (no pick) whose story cites a line it was not given is still the question, one call', async () => {
    const { model, seen } = seq(UNCITED, STORY_OK);
    const { d, calls } = rig({ begins: { [STORY]: [storyBegin()] }, model });
    await go(d, STORY);
    expect(seen).toHaveLength(1);
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toEqual({ decision: 'ask' });
  });
  it('no room left for the retry after a pick "ask": a failure with Retry, never the question', async () => {
    const { model, seen } = seq(ASK, STORY_OK);
    const r = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: 'Last week she came late.' }] })] }, model, over: { startedAt: 0, now: () => 10 * 60_000 } });
    const res = await go(r.d, STORY);
    expect(seen).toHaveLength(1);
    expect(res.status).toBe(502);
    expect(of(r.calls, '_clarify_complete_run')).toHaveLength(0);
    expect(of(r.calls, '_clarify_fail')).toHaveLength(1);
  });
  // the stub stands in for the model in e2e (decision 30, 2026-12-07): an intention alone gets a story that cites "topic" and does not copy it
  it('the stub: a pick with no owner line and nothing typed writes a story citing the intention, one call, never its words', async () => {
    const { d, calls, modelCalls } = rig({ begins: { [STORY]: [pick({ owner_lines: [] })] } });
    const r = await go(d, STORY);
    expect(r).toEqual({ status: 200, body: { state: 'done', draft_id: STORY } });
    expect(modelCalls).toHaveLength(1);
    const done = of(calls, '_clarify_complete_run')[0]!.args.p_result as { decision: string; text: string; cited: string[] };
    expect(done).toEqual({ decision: 'story', text: 'That is why this point matters to me.', cited: ['instruction'] }); // one sentence; the topic is stored as the instruction
  });
  // round 49 (Opus): the place A e2e puts STUB-ASK in the owner's own message. After a pick the real model is told not to ask (STORY_FIRMER) and obeys,
  // so the stub's STUB-ASK steers only a typed answer; a model that keeps asking after a pick is covered above with real-shaped bodies
  it('the stub: after a pick, STUB-ASK in an owner line does not ask; the story is drafted', async () => {
    const { d, calls } = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: 'STUB-REASON I ran meetings that way for a year | STUB-ASK' }] })] } });
    const r = await go(d, STORY);
    expect(r).toEqual({ status: 200, body: { state: 'done', draft_id: STORY } }); // (the stub copies the line, so the voice check's one rewrite runs first)
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toMatchObject({ decision: 'story', cited: [L1] });
    expect(of(calls, '_clarify_fail')).toHaveLength(0);
  });
  it('CONTROL: a typed answer (no pick) with STUB-ASK in an owner line still asks', async () => {
    const { d, calls } = rig({ begins: { [STORY]: [storyBegin({ owner_lines: [{ id: L1, text: 'I ran meetings that way STUB-ASK' }] })] } });
    await go(d, STORY);
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toEqual({ decision: 'ask' });
  });
  it('CONTROL: the stub with no owner line, no intention and nothing typed still asks', async () => {
    const { d, calls } = rig({ begins: { [STORY]: [storyBegin({ owner_lines: [] })] } });
    await go(d, STORY);
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toEqual({ decision: 'ask' });
  });
  it('a pick with no owner line sends owner_lines [] with the intention (the intention is the source)', async () => {
    const { model, seen } = seq(STORY_OK);
    const { d } = rig({ begins: { [STORY]: [pick({ owner_lines: [] })] }, model });
    await go(d, STORY);
    expect(seen[0]).toMatch(/"owner_lines":\s*\[\]/);
    expect(seen[0]).toContain('Why I need her to confirm the pickup time');
  });
  it('a story that rests only on the intention keeps at most two sentences; the cut is logged by count, never by text', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const FOUR = body({ decision: 'story', sentences: ['I need her to confirm.', 'It matters to me.', 'I keep waiting.', 'I want a clear answer.'].map((text) => ({ text, line_ids: ['topic'] })) });
    const { model } = seq(FOUR);
    const { d, calls } = rig({ begins: { [STORY]: [pick({ owner_lines: [] })] }, model });
    await go(d, STORY);
    const done = of(calls, '_clarify_complete_run')[0]!.args.p_result as { decision: string; text: string };
    expect(done.text).toBe('I need her to confirm. It matters to me.');
    expect(JSON.stringify(log.mock.calls)).toContain('"trimmed":2');
    expect(JSON.stringify(log.mock.calls)).not.toContain('I keep waiting');
    // CONTROL: a story that cites a real owner line is not cut
    const GROUNDED = body({ decision: 'story', sentences: ['Last week she came late.', 'I waited an hour.', 'It matters to me.'].map((text) => ({ text, line_ids: [L1] })) });
    const r2 = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: 'Last week she came late and I waited an hour at the gate.' }] })] }, model: seq(GROUNDED).model });
    await go(r2.d, STORY);
    expect((of(r2.calls, '_clarify_complete_run')[0]!.args.p_result as { text: string }).text).toBe('Last week she came late. I waited an hour. It matters to me.');
  });
  it('a story that cites only the intention is valid and stored (cited as the owner\'s own words)', async () => {
    const { model, seen } = seq(STORY_OK);
    const { d, calls } = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: 'Last week she came late.' }] })] }, model });
    await go(d, STORY);
    expect(seen).toHaveLength(1);
    const done = of(calls, '_clarify_complete_run')[0]!.args;
    expect(done.p_result).toMatchObject({ decision: 'story', cited: ['instruction'] });
  });
  it('a pick with no owner line still calls the model: the intention alone is enough for a short story', async () => {
    const { model, seen } = seq(STORY_OK);
    const { d, calls } = rig({ begins: { [STORY]: [pick({ owner_lines: [] })] }, model });
    await go(d, STORY);
    expect(seen).toHaveLength(1);
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toMatchObject({ decision: 'story' });
  });
  it('a story that reuses the owner\'s appeal to the partner is rewritten once (synthetic text); a second violation never fails the run', async () => {
    const APPEAL = 'You said you would confirm the pickup time and then you went quiet again, please just tell me the time tonight.';
    const COPIED = body({ decision: 'story', sentences: [{ text: APPEAL, line_ids: [L1] }] });
    const CLEAN = body({ decision: 'story', sentences: [{ text: 'Last week the pickup time was never confirmed and I waited an hour at the gate.', line_ids: [L1] }] });
    const a = seq(COPIED, CLEAN);
    const ok = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: APPEAL }] })] }, model: a.model });
    await go(ok.d, STORY);
    expect(a.seen).toHaveLength(2);
    expect(a.seen[1]).toMatch(/spoke to another person/);
    expect(of(ok.calls, '_clarify_complete_run')[0]!.args.p_result).toMatchObject({ decision: 'story', cited: [L1] });
    // founder: a picked intention always gives a story. A second violation keeps the better story (fewer violating sentences; a tie keeps the retry's), and logs it
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const TWO = body({ decision: 'story', sentences: [{ text: APPEAL, line_ids: [L1] }, { text: 'I need you to say it.', line_ids: ['topic'] }] });
    const ONE = body({ decision: 'story', sentences: [{ text: APPEAL, line_ids: [L1] }, { text: 'Plans moved twice that week.', line_ids: [L1] }] });
    const fewer = seq(TWO, ONE);
    const r1 = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: APPEAL }] })] }, model: fewer.model });
    expect((await go(r1.d, STORY)).status).toBe(200);
    expect((of(r1.calls, '_clarify_complete_run')[0]!.args.p_result as { text: string }).text).toContain('Plans moved twice');
    expect(of(r1.calls, '_clarify_fail')).toHaveLength(0);
    expect(JSON.stringify(log.mock.calls)).toContain('"violations":1');
    const keep = seq(ONE, TWO);
    const r2 = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: APPEAL }] })] }, model: keep.model });
    await go(r2.d, STORY);
    expect((of(r2.calls, '_clarify_complete_run')[0]!.args.p_result as { text: string }).text).toContain('Plans moved twice');
    const asks = seq(COPIED, ASK);
    const r4 = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: APPEAL }] })] }, model: asks.model });
    expect((await go(r4.d, STORY)).status).toBe(200); // the retry asked: the first story stands
    expect(of(r4.calls, '_clarify_complete_run')[0]!.args.p_result).toMatchObject({ decision: 'story' });
    const same = seq(COPIED, COPIED);
    const r3 = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: APPEAL }] })] }, model: same.model });
    expect((await go(r3.d, STORY)).status).toBe(200);
    expect(of(r3.calls, '_clarify_complete_run')[0]!.args.p_result).toMatchObject({ decision: 'story' });
    expect(of(r3.calls, '_clarify_fail')).toHaveLength(0);
  });
  it('a rewrite charges both calls, whichever story is kept; a retry with no answer charges the reservation', async () => {
    const APPEAL = 'You said you would confirm the pickup time and then you went quiet again, please just tell me the time tonight.';
    // two prices, so a charge that counts one call twice cannot pass for the sum of both
    const priced = (o: unknown, tokens: number) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(o) }] } }], usageMetadata: { promptTokenCount: tokens, candidatesTokenCount: 5 } });
    const CLEAN = (tokens: number) => priced({ decision: 'story', sentences: [{ text: 'Plans moved twice that week.', line_ids: [L1] }] }, tokens);
    const ONE = priced({ decision: 'story', sentences: [{ text: APPEAL, line_ids: [L1] }, { text: 'Plans moved twice that week.', line_ids: [L1] }] }, 1000);
    const TWO = priced({ decision: 'story', sentences: [{ text: APPEAL, line_ids: [L1] }, { text: 'I need you to say it.', line_ids: ['topic'] }] }, 100000);
    const usd = async (...bodies: unknown[]) => {
      const m = seq(...bodies);
      const r = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: APPEAL }] })] }, model: m.model });
      await go(r.d, STORY);
      return of(r.calls, '_clarify_complete_run')[0]!.args.p_usd as number;
    };
    const cheap = await usd(CLEAN(1000)); // one clean call at each price
    const dear = await usd(CLEAN(100000));
    expect(dear).toBeGreaterThan(cheap);
    expect(await usd(ONE, TWO)).toBeCloseTo(cheap + dear); // the first story is kept: the retry is still paid
    expect(await usd(TWO, ONE)).toBeCloseTo(dear + cheap); // the retry's story is kept: the first call is still paid
    const failed: ClarifyDeps['callModel'] = (() => { let n = 0; return async () => (++n === 1 ? { status: 200, body: TWO as never } : { status: 500, body: null as never }); })();
    const r = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: APPEAL }] })] }, model: failed });
    await go(r.d, STORY);
    expect(of(r.calls, '_clarify_complete_run')[0]!.args.p_usd).toBe(0.27); // the retry's cost is unknown: the reservation is charged
  });
  it('no room left in the invocation: the first story is kept and no rewrite call starts', async () => {
    const APPEAL = 'You said you would confirm the pickup time and then you went quiet again, please just tell me the time tonight.';
    const BAD = body({ decision: 'story', sentences: [{ text: APPEAL, line_ids: [L1] }] });
    const { model, seen } = seq(BAD, STORY_OK);
    const r = rig({ begins: { [STORY]: [pick({ owner_lines: [{ id: L1, text: APPEAL }] })] }, model, over: { startedAt: 0, now: () => 10 * 60_000 } });
    expect((await go(r.d, STORY)).status).toBe(200);
    expect(seen).toHaveLength(1);
    expect(of(r.calls, '_clarify_complete_run')[0]!.args.p_result).toMatchObject({ decision: 'story' });
    expect(of(r.calls, '_clarify_fail')).toHaveLength(0);
  });
  it('CONTROL: a typed answer that gets "ask" is stored as the question, with one model call', async () => {
    const { model, seen } = seq(ASK);
    const { d, calls } = rig({ begins: { [STORY]: [storyBegin()] }, model });
    await go(d, STORY);
    expect(seen).toHaveLength(1);
    expect(of(calls, '_clarify_complete_run')[0]!.args.p_result).toEqual({ decision: 'ask' });
  });
});
