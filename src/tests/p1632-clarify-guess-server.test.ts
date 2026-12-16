/**
 * P1632 decision 26: the guess run of clarify-draft, offline. A guess run (guesses, ask, draft then story), the check that a guess never repeats another
 * person's words, every failure, and the time left for the story. Each refusal sits next to the same thing succeeding (the control).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { handleClarifyDraft, type ClarifyDeps } from '../../supabase/functions/clarify-draft/handler';
import { clarifyStub } from '../../supabase/functions/clarify-draft/clarify-model';
import { buildGuessRequest, parseGuessResponse, quotesOther, otherRuns, type GuessRun } from '../../supabase/functions/clarify-draft/guess-model';

const OWNER = '11111111-1111-4111-8111-111111111111';
const G = '55555555-5555-4555-8555-555555555555';
const TOKEN = '66666666-6666-4666-8666-666666666666';
const TOKEN2 = '88888888-8888-4888-8888-888888888888';
const [R1, R2] = ['a1000000-0000-4000-8000-000000000001', 'a1000000-0000-4000-8000-000000000002'];
const OTHER_TEXT = 'we lost the whole summer because nobody wanted to decide anything';
const OWNER_TEXT = 'I told them it scared me';

type Obj = Record<string, unknown>;
type Call = { name: string; args: Obj };

const guessBegin = (over: Obj = {}, ctx: Obj = {}): Obj => ({
  status: 'run', kind: 'guess', draft_id: G, run_token: TOKEN, owner_id: OWNER, reserved_usd: 0.27, target: 'story', place: 'A',
  context: { point: { id: 'p1', text: 'Deciding late costs more' }, story: null, doc: null, rows: [{ id: R1, text: OWNER_TEXT, who: 'owner' }, { id: R2, text: OTHER_TEXT, who: 'other' }], owner_lines: [], ...ctx },
  ...over,
});
const storyBegin = (): Obj => ({ status: 'run', kind: 'story', draft_id: G, run_token: TOKEN2, owner_id: OWNER, reserved_usd: 0.27, owner_lines: [{ id: R1, text: OWNER_TEXT }], owner_instruction: null, previous_story: null });
const withRows = (rows: Array<{ text: string; who: 'owner' | 'other' }>, over: Obj = {}, ctx: Obj = {}) =>
  guessBegin(over, { rows: rows.map((r, i) => ({ id: `a1000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, ...r })), ...ctx });

function rig(opts: { begins?: unknown[]; complete?: (args: Obj) => { data: unknown; error: { code?: string } | null }; model?: ClarifyDeps['callModel']; over?: Partial<ClarifyDeps> } = {}) {
  const calls: Call[] = [];
  const modelCalls: unknown[] = [];
  const begins = [...(opts.begins ?? [])];
  const stub = clarifyStub();
  const d: ClarifyDeps = {
    cors: {}, envReady: true, enabled: true,
    authUser: async (t) => (t === 'good' ? OWNER : null), hasTerms: async () => true,
    loadDraft: async (id) => ({ owner_id: id === G ? OWNER : 'x' }), loadTopicSet: async () => null,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === '_clarify_begin_run') return { data: begins.shift() ?? { status: 'gone' }, error: null };
      if (name === '_clarify_complete_run') return opts.complete ? opts.complete(args) : { data: { status: 'guesses' }, error: null };
      return { data: true, error: null };
    },
    callModel: opts.model ?? (async (req, s) => { modelCalls.push(req); return await stub(req, s); }),
    sleep: async () => {}, random: () => 0.5, ...opts.over,
  };
  return { d, calls, modelCalls };
}
const go = async (d: ClarifyDeps) => {
  const r = await handleClarifyDraft(new Request('https://x.test/clarify-draft', { method: 'POST', headers: { Authorization: 'Bearer good', 'Content-Type': 'application/json' }, body: JSON.stringify({ draft_id: G }) }), d);
  return { status: r.status, body: await r.json() as Obj };
};
const of = (c: Call[], n: string) => c.filter((x) => x.name === n);
const done = (c: Call[]) => of(c, '_clarify_complete_run')[0]!.args;
const failOf = (c: Call[]) => of(c, '_clarify_fail')[0]?.args;
const reqText = (m: unknown) => (m as { contents: Array<{ parts: Array<{ text: string }> }> }).contents[0]!.parts[0]!.text;

afterEach(() => vi.restoreAllMocks());

describe('a guess run', () => {
  it('stores up to three guesses and answers guesses, without the guess text (CONTROL for every refusal below)', async () => {
    const { d, calls } = rig({ begins: [guessBegin()] });
    const r = await go(d);
    expect(r).toEqual({ status: 200, body: { state: 'guesses', draft_id: G } });
    const a = done(calls);
    expect(a).toMatchObject({ p_draft: G, p_run: TOKEN, p_topics: null, p_kept: null });
    expect((a.p_result as { decision: string; guesses: string[] })).toMatchObject({ decision: 'guesses' });
    expect((a.p_result as { guesses: string[] }).guesses).toHaveLength(3);
    expect(a.p_usd as number).toBeLessThan(0.27);
    expect(of(calls, '_clarify_fail')).toHaveLength(0);
  });

  it('sends the context as data with who marked, the guess prompt, and nothing else', async () => {
    const { d, modelCalls } = rig({ begins: [guessBegin()] });
    await go(d);
    const req = modelCalls[0] as { systemInstruction: { parts: Array<{ text: string }> } };
    expect(req.systemInstruction.parts[0]!.text).toContain('LIVE GUESS ADAPTER');
    const text = reqText(req);
    const data = JSON.parse(text.slice(text.indexOf('\n') + 1)) as Obj;
    expect(Object.keys(data).sort()).toEqual(['context', 'place', 'target']);
    expect((data.context as { rows: Array<{ who: string }> }).rows.map((r) => r.who)).toEqual(['owner', 'other']);
    expect(text.slice(0, text.indexOf('\n'))).toMatch(/DATA/);
  });

  it('no usable context: ask; the model says ask: ask', async () => {
    const a = rig({ begins: [guessBegin({}, { point: null, rows: [], owner_lines: [] })], complete: () => ({ data: { status: 'ask' }, error: null }) });
    expect(await go(a.d)).toEqual({ status: 200, body: { state: 'ask', draft_id: G } });
    expect(done(a.calls).p_result).toEqual({ decision: 'ask' });
    const b = rig({ begins: [withRows([{ text: 'STUB-GUESS-ASK x', who: 'owner' }])], complete: () => ({ data: { status: 'ask' }, error: null }) });
    await go(b.d);
    expect(done(b.calls).p_result).toEqual({ decision: 'ask' });
  });

  it('STUB-ASK steers the STORY step only: a guess run with it in the context still makes guesses (one message drives both steps in the browser spec)', async () => {
    const a = rig({ begins: [withRows([{ text: 'STUB-ASK x', who: 'owner' }])] });
    await go(a.d);
    expect((done(a.calls).p_result as { decision: string }).decision).toBe('guesses');
  });

  it('more than three guesses keep three; a long one is cut to 120 characters (decision 30); blanks are dropped', async () => {
    const many = rig({ begins: [withRows([{ text: 'STUB-MANY x', who: 'owner' }])] });
    await go(many.d);
    expect((done(many.calls).p_result as { guesses: string[] }).guesses).toHaveLength(3);
    const long = rig({ begins: [withRows([{ text: 'STUB-LONG x', who: 'owner' }])] });
    await go(long.d);
    const gs = (done(long.calls).p_result as { guesses: string[] }).guesses;
    expect(Array.from(gs[0]!)).toHaveLength(120);
    const blank = rig({ model: async () => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ decision: 'guesses', guesses: ['  ', 'I was there.', 5, null] }) }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } } }), begins: [guessBegin()] });
    await go(blank.d);
    expect((done(blank.calls).p_result as { guesses: string[] }).guesses).toEqual(['I was there.']);
  });
});

describe('a guess never repeats another person\'s words', () => {
  it('a guess that copies another person\'s row is dropped, a clean one stays; the log counts it', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const { d, calls } = rig({ begins: [withRows([{ text: 'STUB-QUOTE', who: 'owner' }, { text: OTHER_TEXT, who: 'other' }])] });
    await go(d);
    const gs = (done(calls).p_result as { guesses: string[] }).guesses;
    expect(gs).toHaveLength(1);
    expect(gs[0]).not.toContain('nobody wanted to decide');
    expect(JSON.stringify(log.mock.calls)).toContain('"dropped":1');
  });
  it('CONTROL: the same words in the OWNER\'s row are the owner\'s own and stay', async () => {
    const { d, calls } = rig({ begins: [withRows([{ text: 'STUB-QUOTE', who: 'owner' }, { text: OTHER_TEXT, who: 'owner' }])] });
    // no "other" row: the stub copies nothing, so the guesses are the clean ones; the copy check is for other people only
    await go(d);
    expect((done(calls).p_result as { guesses: string[] }).guesses.length).toBeGreaterThan(0);
    const direct = parseGuessResponse({ candidates: [{ content: { parts: [{ text: JSON.stringify({ decision: 'guesses', guesses: [OTHER_TEXT] }) }] } }] }, guessBegin({}, { rows: [{ id: R1, text: OTHER_TEXT, who: 'owner' }] }) as unknown as GuessRun);
    expect(direct).toMatchObject({ ok: true, decision: 'guesses', guesses: [OTHER_TEXT], dropped: 0 });
  });
  it('every guess a copy: the result is ask, not an empty list', async () => {
    const copy = rig({ begins: [withRows([{ text: OTHER_TEXT, who: 'other' }])], model: async () => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ decision: 'guesses', guesses: [OTHER_TEXT, `so ${OTHER_TEXT}`] }) }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } } }) });
    await go(copy.d);
    expect(done(copy.calls).p_result).toEqual({ decision: 'ask' });
  });
  describe('the 8-word rule', () => {
    const runs = otherRuns([{ id: 'x', text: 'One two three four five six seven eight nine ten', who: 'other' }, { id: 'y', text: 'my own words are mine to say', who: 'owner' }]);
    it('8 words in a row are a quotation; 7 are not', () => {
      expect(quotesOther('so one two three four five six seven eight', runs)).toBe(true);
      expect(quotesOther('so one two three four five six seven', runs)).toBe(false);
    });
    it('case and punctuation are ignored', () => {
      expect(quotesOther('ONE, two; three... four! five? six - seven (eight)', runs)).toBe(true);
    });
    it('the same words out of order, or with one word changed in the middle, are not', () => {
      expect(quotesOther('eight seven six five four three two one', runs)).toBe(false);
      expect(quotesOther('one two three four FIVE-AND-A-HALF six seven eight', runs)).toBe(false);
    });
    it('the run may start anywhere in the other row and reach its end', () => {
      expect(quotesOther('three four five six seven eight nine ten', runs)).toBe(true);
    });
    it('the owner\'s row is never in the set', () => { expect(quotesOther('my own words are mine to say', runs)).toBe(false); });
    it('works for any script', () => {
      const r = otherRuns([{ id: 'z', text: 'мы потеряли всё лето потому что никто не хотел решать', who: 'other' }]);
      expect(quotesOther('Мы потеряли всё лето, потому что никто не хотел', r)).toBe(true);
    });
  });
});

describe('the context holds the answer: draft, then the story', () => {
  it('a story target with an owner row: sends draft, and the same draft runs as a story in this invocation', async () => {
    const { d, calls, modelCalls } = rig({
      begins: [withRows([{ text: 'STUB-DRAFT I lost my job', who: 'owner' }]), storyBegin()],
      complete: (a) => ({ data: a.p_run === TOKEN ? { status: 'queued' } : { status: 'done' }, error: null }),
    });
    const r = await go(d);
    expect(r).toEqual({ status: 200, body: { state: 'queued', draft_id: G, next_state: 'done' } });
    expect(of(calls, '_clarify_complete_run').map((c) => (c.args.p_result as { decision: string }).decision)).toEqual(['draft', 'story']);
    expect(of(calls, '_clarify_begin_run')).toHaveLength(2);
    expect(modelCalls).toHaveLength(2);
  });
  it('draft with no owner row, or for a point, is sent as ask (CONTROL: the story target with an owner row sends draft)', async () => {
    const noOwner = rig({ begins: [withRows([{ text: 'STUB-DRAFT x', who: 'other' }])], complete: () => ({ data: { status: 'ask' }, error: null }) });
    await go(noOwner.d);
    expect(done(noOwner.calls).p_result).toEqual({ decision: 'ask' });
    const point = rig({ begins: [withRows([{ text: 'STUB-DRAFT x', who: 'owner' }], { target: 'point', place: 'D' })], complete: () => ({ data: { status: 'ask' }, error: null }) });
    await go(point.d);
    expect(done(point.calls).p_result).toEqual({ decision: 'ask' });
    const ok = rig({ begins: [withRows([{ text: 'STUB-DRAFT x', who: 'owner' }])], complete: () => ({ data: { status: 'queued' }, error: null }) });
    await go(ok.d);
    expect(done(ok.calls).p_result).toEqual({ decision: 'draft' });
  });
  it('little time left: the story stays queued for the client, nothing begun for it', async () => {
    let t = 0;
    const stub = clarifyStub();
    const modelCalls: unknown[] = [];
    const { d, calls } = rig({
      begins: [withRows([{ text: 'STUB-DRAFT x', who: 'owner' }]), storyBegin()],
      complete: () => ({ data: { status: 'queued' }, error: null }),
      model: async (req, s) => { modelCalls.push(req); const o = await stub(req, s); t += 60_000; return o; },
      over: { now: () => t },
    });
    expect((await go(d)).body).toEqual({ state: 'queued', draft_id: G, next_state: 'queued' });
    expect(of(calls, '_clarify_begin_run')).toHaveLength(1);
    expect(modelCalls).toHaveLength(1);
  });
  it('a story that fails afterwards leaves the guess result in place (200, next_state failed)', async () => {
    let n = 0;
    const stub = clarifyStub();
    const { d, calls } = rig({
      begins: [withRows([{ text: 'STUB-DRAFT x', who: 'owner' }]), storyBegin()],
      complete: () => ({ data: { status: 'queued' }, error: null }),
      model: async (req, s) => (++n === 1 ? await stub(req, s) : { status: 500, body: null }),
    });
    const r = await go(d);
    expect(r).toEqual({ status: 200, body: { state: 'queued', draft_id: G, next_state: 'failed' } });
    expect(failOf(calls)).toMatchObject({ p_usd: 0.27, p_run: TOKEN2 });
  });
  it('only one story: a story that names a next draft starts nothing', async () => {
    const { d, calls } = rig({
      begins: [withRows([{ text: 'STUB-DRAFT x', who: 'owner' }]), storyBegin(), guessBegin()],
      complete: (a) => ({ data: a.p_run === TOKEN ? { status: 'queued' } : { status: 'done', next_draft_id: G, next_state: 'queued' }, error: null }),
    });
    await go(d);
    expect(of(calls, '_clarify_begin_run')).toHaveLength(2);
  });
});

describe('every way a guess run can fail', () => {
  it('not JSON: failed BAD_OUTPUT, charged what it cost, nothing stored', async () => {
    const { d, calls } = rig({ begins: [withRows([{ text: 'STUB-JUNK', who: 'owner' }])] });
    expect(await go(d)).toEqual({ status: 502, body: { state: 'failed', draft_id: G, code: 'BAD_OUTPUT' } });
    expect(failOf(calls)).toMatchObject({ p_code: 'bad_output', p_run: TOKEN });
    expect(failOf(calls)!.p_usd as number).toBeLessThan(0.27);
    expect(of(calls, '_clarify_complete_run')).toHaveLength(0);
  });
  it('an unknown decision, or guesses that are not a list: bad output', async () => {
    for (const obj of [{ decision: 'maybe' }, { decision: 'guesses', guesses: 'I think so' }, { decision: 'guesses' }]) {
      const { d, calls } = rig({ begins: [guessBegin()], model: async () => ({ status: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1 } } }) });
      expect((await go(d)).status).toBe(502);
      expect(failOf(calls)).toMatchObject({ p_code: 'bad_output' });
    }
  });
  it('provider 429: capped, released (a refused request costs nothing); 500 and a throw: charged in full', async () => {
    const a = rig({ begins: [guessBegin()], model: async () => ({ status: 429, body: null }) });
    expect(await go(a.d)).toEqual({ status: 429, body: { state: 'capped', draft_id: G, code: 'CAPPED' } });
    expect(failOf(a.calls)).toMatchObject({ p_code: 'cap', p_usd: 0 });
    const b = rig({ begins: [guessBegin()], model: async () => ({ status: 500, body: null }) });
    await go(b.d);
    expect(failOf(b.calls)).toMatchObject({ p_usd: 0.27 });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const c = rig({ begins: [guessBegin()], model: async () => { throw new Error('boom'); } });
    expect((await go(c.d)).status).toBe(502);
    expect(failOf(c.calls)).toMatchObject({ p_code: 'error', p_usd: 0.27 });
  });
  it('a context too large for the model: 422, nothing sent, released', async () => {
    const { d, calls, modelCalls } = rig({ begins: [withRows([{ text: 'x'.repeat(260_000), who: 'other' }])] });
    expect(await go(d)).toEqual({ status: 422, body: { state: 'failed', draft_id: G, code: 'TOO_LARGE' } });
    expect(failOf(calls)).toMatchObject({ p_code: 'too_large', p_usd: null });
    expect(modelCalls).toHaveLength(0);
  });
  it('the store says gone (the owner answered, the run was cancelled): 200 gone, no fail record, no retry, no story; says failed or errors: 502 and an error charges the run', async () => {
    const a = rig({ begins: [guessBegin()], complete: () => ({ data: { status: 'gone' }, error: null }) });
    expect(await go(a.d)).toEqual({ status: 200, body: { state: 'gone', draft_id: G } });
    expect(of(a.calls, '_clarify_fail')).toHaveLength(0);
    expect(of(a.calls, '_clarify_complete_run')).toHaveLength(1); // no retry
    const b = rig({ begins: [guessBegin()], complete: () => ({ data: { status: 'failed' }, error: null }) });
    expect((await go(b.d)).body).toMatchObject({ state: 'failed', code: 'BAD_OUTPUT' });
    const c = rig({ begins: [guessBegin()], complete: () => ({ data: null, error: { code: '40001' } }) });
    expect((await go(c.d)).status).toBe(502);
    expect(failOf(c.calls)).toMatchObject({ p_code: 'complete', p_run: TOKEN });
  });
  it.each([
    [{ status: 'gone' }, 409], [{ status: 'busy' }, 202], [{ status: 'capped' }, 429], [{ status: 'guesses' }, 200], [{ status: 'ask' }, 200], [{ status: 'failed' }, 502],
  ])('begin %j makes no model call', async (begin, status) => {
    const { d, modelCalls, calls } = rig({ begins: [begin] });
    expect((await go(d)).status).toBe(status);
    expect(modelCalls).toHaveLength(0);
    expect(calls.map((c) => c.name)).toEqual(['_clarify_begin_run']);
  });
  it('guess begin busy (someone being erased): 202 running, no model call, no fail record, no retry; gone (point deleted): 409', async () => {
    const busy = rig({ begins: [{ status: 'busy' }, guessBegin()] });
    expect(await go(busy.d)).toEqual({ status: 202, body: { state: 'running', draft_id: G } });
    expect(of(busy.calls, '_clarify_begin_run')).toHaveLength(1);
    expect(of(busy.calls, '_clarify_fail')).toHaveLength(0);
    expect(busy.modelCalls).toHaveLength(0);
    const gone = rig({ begins: [{ status: 'gone' }] });
    expect((await go(gone.d)).status).toBe(409);
    expect(of(gone.calls, '_clarify_fail')).toHaveLength(0);
  });
  it('logs no guess and no context text', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await go(rig({ begins: [guessBegin()] }).d);
    await go(rig({ begins: [guessBegin()], model: async () => ({ status: 500, body: null }) }).d);
    const all = JSON.stringify([...log.mock.calls, ...err.mock.calls]);
    for (const s of [OTHER_TEXT, OWNER_TEXT, 'Deciding late', 'came to this through']) expect(all).not.toContain(s);
    expect(log.mock.calls.length + err.mock.calls.length).toBeGreaterThan(0);
  });
});

describe('request and parser edges', () => {
  it('the request builder is null when the context does not fit', () => {
    expect(buildGuessRequest({ target: 'story', place: 'A', context: { rows: [{ id: 'a', text: 'x'.repeat(260_000), who: 'owner' }] } })).toBeNull();
    expect(buildGuessRequest({ target: 'story', place: 'A', context: { rows: [{ id: 'a', text: 'short', who: 'owner' }] } })).not.toBeNull();
  });
  it('a blocked or empty reply is a failure that carries its cost', () => {
    expect(parseGuessResponse({ promptFeedback: { blockReason: 'SAFETY' }, usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 0 } }, guessBegin() as unknown as GuessRun)).toMatchObject({ ok: false, code: 'blocked' });
    expect(parseGuessResponse({ candidates: [{ content: { parts: [{ text: '' }] } }] }, guessBegin() as unknown as GuessRun)).toMatchObject({ ok: false, code: 'empty' });
  });
});

// decision 26 (founder): when the context holds anything, "ask" is not an answer. One retry with a firmer instruction, then the question stands.
const modelBody = (obj: unknown, tokens = 1000) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(obj) }] } }], usageMetadata: { promptTokenCount: tokens, candidatesTokenCount: 50 } });
const ASK = modelBody({ decision: 'ask', guesses: null });
const GUESSES = modelBody({ decision: 'guesses', guesses: ['I came to this through my own year of doing it.', 'Someone close to me went through it.'] });
const sequence = (...bodies: unknown[]) => {
  const seen: string[] = [];
  const model: ClarifyDeps['callModel'] = async (req) => { seen.push(reqText(req)); return { status: 200, body: bodies[Math.min(seen.length - 1, bodies.length - 1)] as never }; };
  return { model, seen };
};

describe('ask is not allowed when the context holds something', () => {
  it('the prompt forbids it', async () => {
    const { CLARIFY_GUESS_SYSTEM_PROMPT: p } = await import('../../supabase/functions/clarify-draft/clarify-guess-prompt.generated');
    expect(p).toMatch(/never "ask" when the context holds/i);
  });

  it('the model asks, the retry (a firmer instruction) guesses: the guesses are stored, both calls are charged together', async () => {
    const { model, seen } = sequence(ASK, GUESSES);
    const { d, calls } = rig({ begins: [guessBegin()], model });
    const r = await go(d);
    expect(r.status).toBe(200);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toMatch(/must not answer "ask"/);
    expect(seen[0]).not.toMatch(/must not answer "ask"/);
    expect((done(calls).p_result as { decision: string }).decision).toBe('guesses');
    expect(of(calls, '_clarify_complete_run')).toHaveLength(1);
    expect(done(calls).p_usd as number).toBeGreaterThan(0.0001);
  });

  it('the retry is charged with the first call: the spend is higher than a single call\'s', async () => {
    const one = rig({ begins: [guessBegin()], model: sequence(GUESSES).model });
    await go(one.d);
    const two = rig({ begins: [guessBegin()], model: sequence(ASK, GUESSES).model });
    await go(two.d);
    expect(done(two.calls).p_usd as number).toBeGreaterThan(done(one.calls).p_usd as number);
  });

  it('a retry that returns no body still counts as a call: the reservation is charged', async () => {
    let n = 0;
    const model: ClarifyDeps['callModel'] = async () => (++n === 1 ? { status: 200, body: ASK as never } : { status: 500, body: null as never });
    const { d, calls } = rig({ begins: [guessBegin()], model });
    expect((await go(d)).status).toBe(200);
    expect(n).toBe(2);
    expect((done(calls).p_result as { decision: string }).decision).toBe('ask');
    expect(done(calls).p_usd).toBe(guessBegin().reserved_usd);
  });

  it('a call that reports no usage makes the run cost unknown: the reservation is charged, not 0', async () => {
    const NO_USAGE = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ decision: 'guesses', guesses: ['I came to this through my own year of doing it.'] }) }] } }] };
    const { d, calls } = rig({ begins: [guessBegin()], model: sequence(ASK, NO_USAGE).model });
    await go(d);
    expect(done(calls).p_usd).toBe(guessBegin().reserved_usd);
  });

  it('CONTROL: both calls priced: the sum, below the reservation', async () => {
    const { d, calls } = rig({ begins: [guessBegin()], model: sequence(ASK, GUESSES).model });
    await go(d);
    expect(done(calls).p_usd as number).toBeLessThan(guessBegin().reserved_usd as number);
  });

  it('asks twice: the question stands after exactly two calls, nothing is failed', async () => {
    const { model, seen } = sequence(ASK, ASK);
    const { d, calls } = rig({ begins: [guessBegin()], model });
    const r = await go(d);
    expect(seen).toHaveLength(2);
    expect((done(calls).p_result as { decision: string }).decision).toBe('ask');
    expect(r.status).toBe(200);
    expect(of(calls, '_clarify_fail')).toHaveLength(0);
  });

  it('a draft decision that cannot be one (no owner row) counts as ask and is retried', async () => {
    const { model, seen } = sequence(modelBody({ decision: 'draft', guesses: null }), GUESSES);
    const { d, calls } = rig({ begins: [withRows([{ text: OTHER_TEXT, who: 'other' }])], model });
    await go(d);
    expect(seen).toHaveLength(2);
    expect((done(calls).p_result as { decision: string }).decision).toBe('guesses');
  });

  it('CONTROL: an empty context asks at once, with one call and no retry', async () => {
    const { model, seen } = sequence(ASK, GUESSES);
    const { d, calls } = rig({ begins: [guessBegin({}, { point: null, rows: [], owner_lines: [] })], model });
    await go(d);
    expect(seen).toHaveLength(1);
    expect((done(calls).p_result as { decision: string }).decision).toBe('ask');
  });

  it('CONTROL: a first answer of guesses is not retried', async () => {
    const { model, seen } = sequence(GUESSES, ASK);
    const { d } = rig({ begins: [guessBegin()], model });
    await go(d);
    expect(seen).toHaveLength(1);
  });

  it('no room left in the invocation: the ask is stored without a retry', async () => {
    const { model, seen } = sequence(ASK, GUESSES);
    const { d, calls } = rig({ begins: [guessBegin()], model, over: { startedAt: 0, now: () => 10 * 60_000 } });
    await go(d);
    expect(seen).toHaveLength(1);
    expect((done(calls).p_result as { decision: string }).decision).toBe('ask');
  });
});
