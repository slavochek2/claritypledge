/**
 * P1632 section 5: the upload route of clarify-draft. Gates in order, the kind and size check before any spend, one reservation only for extraction kinds,
 * every way out after a reservation settles, nothing logged. The rpc and the extraction call are fakes.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { handleClarifyDraft, type ClarifyDeps } from '../../supabase/functions/clarify-draft/handler';
import { clarifyStub } from '../../supabase/functions/clarify-draft/clarify-model';
import type { RawExtract } from '../../supabase/functions/clarify-draft/handler-common';

const OWNER = '11111111-1111-4111-8111-111111111111';
const RES = '99999999-9999-4999-8999-999999999999';
const SECRET = 'Anna told me she was fired in March';
type Obj = Record<string, unknown>;
type Call = { name: string; args: Obj };

const usage = { promptTokenCount: 1000, candidatesTokenCount: 500 };
const reply = (text: string) => ({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: usage });
const okExtract = (text = `${SECRET}. It was hard on her.`): RawExtract => async () => ({ response: reply(text), status: 200 });

function rig(over: Partial<ClarifyDeps> = {}, rpcOver: (name: string, args: Obj) => { data: unknown; error: { code?: string } | null } | null = () => null) {
  const calls: Call[] = [];
  const extractCalls: Array<{ request: Obj; signal: AbortSignal }> = [];
  const base = okExtract();
  const d: ClarifyDeps = {
    cors: {}, envReady: true, enabled: true,
    authUser: async (t) => (t === 'good' ? OWNER : null),
    hasTerms: async () => true,
    loadDraft: async () => null, loadTopicSet: async () => null,
    rpc: async (name, args) => {
      calls.push({ name, args });
      const o = rpcOver(name, args);
      if (o) return o;
      return name === '_clarify_file_reserve' ? { data: RES, error: null } : { data: true, error: null };
    },
    callModel: clarifyStub(),
    extract: async (request, signal) => { extractCalls.push({ request, signal }); return await base(request, signal); },
    ...over,
  };
  return { d, calls, extractCalls };
}

async function upload(d: ClarifyDeps, file: { name: string; type: string; content: string | Uint8Array } | null, opts: { token?: string; length?: string | null } = {}) {
  // Request.formData() cannot parse inside this test runtime (jsdom's File is not undici's), so the parsed form is supplied: what the handler reads is
  // an entry that is a string or a file-like object with name, type, size and arrayBuffer, as in Deno
  const enc = new TextEncoder();
  const bytes = file ? (typeof file.content === 'string' ? enc.encode(file.content) : file.content) : new Uint8Array();
  const entry = file ? { name: file.name, type: file.type, size: bytes.length, arrayBuffer: async () => bytes.buffer } : 'x';
  const headers: Record<string, string> = { 'content-type': 'multipart/form-data; boundary=XBOUND' };
  if (opts.length !== null) headers['content-length'] = opts.length ?? String(bytes.length + 200);
  if (opts.token !== '') headers.authorization = `Bearer ${opts.token ?? 'good'}`;
  const req = new Request('https://x.test/clarify-draft', { method: 'POST', headers, body: 'x' });
  (req as unknown as { formData: () => Promise<unknown> }).formData = async () => ({ get: (k: string) => (k === 'file' && file ? entry : null) });
  const out = await handleClarifyDraft(req, d);
  return { status: out.status, body: await out.json() as Obj };
}
const pdf = { name: 'talk.pdf', type: 'application/pdf', content: new Uint8Array([1, 2, 3]) };
const of = (c: Call[], n: string) => c.filter((x) => x.name === n);

afterEach(() => vi.restoreAllMocks());

describe('the gates, in order', () => {
  it('no token: 401, nothing else (CONTROL: the same upload with a token is read)', async () => {
    const a = rig();
    expect((await upload(a.d, pdf, { token: '' })).status).toBe(401);
    expect(a.calls).toHaveLength(0);
    expect((await upload(rig().d, pdf)).status).toBe(200);
  });
  it('a bad token: 401', async () => { expect((await upload(rig().d, pdf, { token: 'bad' })).status).toBe(401); });
  it('not enabled: 503 DISABLED, no reservation', async () => {
    const a = rig({ enabled: false });
    expect(await upload(a.d, pdf)).toEqual({ status: 503, body: { error: 'Drafting is not available yet', code: 'DISABLED' } });
    expect(a.calls).toHaveLength(0);
  });
  it('terms not accepted: 409, no reservation, no extraction', async () => {
    const a = rig({ hasTerms: async () => false });
    expect((await upload(a.d, pdf)).status).toBe(409);
    expect(a.calls).toHaveLength(0);
    expect(a.extractCalls).toHaveLength(0);
  });
  it('terms are checked before the length and the body are read', async () => {
    const a = rig({ hasTerms: async () => false });
    expect((await upload(a.d, pdf, { length: null })).status).toBe(409);
  });
  it('no declared length: 411; a declared length over the cap: 413; neither reserves', async () => {
    const a = rig();
    expect((await upload(a.d, pdf, { length: null })).body).toMatchObject({ code: 'BAD_REQUEST' });
    expect((await upload(a.d, pdf, { length: String(10 * 1024 * 1024) })).body).toMatchObject({ code: 'TOO_LARGE' });
    expect(a.calls).toHaveLength(0);
  });
  it('a form with no file: 400, no reservation', async () => {
    const a = rig();
    expect(await upload(a.d, null)).toEqual({ status: 400, body: { error: 'file is required', code: 'BAD_REQUEST' } });
    expect(a.calls).toHaveLength(0);
  });
  it('wrong method: 405 (a GET with a multipart type)', async () => {
    const r = await handleClarifyDraft(new Request('https://x.test/c', { method: 'GET', headers: { 'content-type': 'multipart/form-data; boundary=x' } }), rig().d);
    expect(r.status).toBe(405);
  });
});

describe('the kind and size are checked before any spend', () => {
  it('an unsupported kind: 415, no reservation', async () => {
    const a = rig();
    expect((await upload(a.d, { name: 'a.mp3', type: 'audio/mpeg', content: 'x' })).body).toMatchObject({ code: 'UNSUPPORTED' });
    expect(a.calls).toHaveLength(0);
    expect(a.extractCalls).toHaveLength(0);
  });
  it('a file over 8 MB that passes the declared-length slack: 413, no reservation', async () => {
    const a = rig();
    const r = await upload(a.d, { name: 'big.pdf', type: 'application/pdf', content: new Uint8Array(8 * 1024 * 1024 + 100) });
    expect(r).toEqual({ status: 413, body: { error: 'File too large', code: 'TOO_LARGE' } });
    expect(a.calls).toHaveLength(0);
  });
  it('text and Markdown cost nothing: no reservation, no extraction (CONTROL: a PDF reserves)', async () => {
    const a = rig();
    expect(await upload(a.d, { name: 'notes.md', type: 'text/markdown', content: 'Anna: hi\nBob: hello' })).toEqual({ status: 200, body: { name: 'notes.md', text: 'Anna: hi\nBob: hello', truncated: false, total: 19 } });
    expect((await upload(a.d, { name: 'notes.txt', type: 'text/plain', content: 'plain' })).status).toBe(200);
    expect(a.calls).toHaveLength(0);
    expect(a.extractCalls).toHaveLength(0);
    await upload(a.d, pdf);
    expect(of(a.calls, '_clarify_file_reserve')).toHaveLength(1);
  });
  it('an empty text file: 422 UNREADABLE, still nothing reserved', async () => {
    const a = rig();
    expect((await upload(a.d, { name: 'e.txt', type: 'text/plain', content: '   ' })).body).toMatchObject({ code: 'UNREADABLE' });
    expect(a.calls).toHaveLength(0);
  });
  it('a long text file: the start kept, the end cut, truncated with the true total', async () => {
    const r = await upload(rig().d, { name: 'long.txt', type: 'text/plain', content: 'a'.repeat(200_050) });
    expect(r.body).toMatchObject({ truncated: true, total: 200_050 });
    expect((r.body.text as string).length).toBe(200_000);
  });
});

describe('an extraction kind: reserve, read, settle', () => {
  it('reserves for the owner, makes one call with a deadline, settles that reservation at the real cost, answers the text', async () => {
    const a = rig();
    const r = await upload(a.d, pdf);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ name: 'talk.pdf', text: `${SECRET}. It was hard on her.`, truncated: false, total: `${SECRET}. It was hard on her.`.length });
    expect(a.calls.map((c) => c.name)).toEqual(['_clarify_file_reserve', '_clarify_file_settle']);
    expect(a.calls[0]!.args).toEqual({ p_owner: OWNER, p_usd: null });
    expect(a.calls[1]!.args).toMatchObject({ p_owner: OWNER, p_reservation: RES });
    expect(a.calls[1]!.args.p_usd as number).toBeGreaterThan(0);
    expect(a.calls[1]!.args.p_usd as number).toBeLessThan(0.35);
    expect(a.extractCalls).toHaveLength(1);
    expect(a.extractCalls[0]!.signal).toBeInstanceOf(AbortSignal);
    expect(a.extractCalls[0]!.signal.aborted).toBe(false);
  });
  it('the daily limit refused the reservation: 429 CAPPED, no extraction, nothing to settle', async () => {
    const a = rig({}, (n) => (n === '_clarify_file_reserve' ? { data: null, error: null } : null));
    expect(await upload(a.d, pdf)).toEqual({ status: 429, body: { error: 'Daily limit reached', code: 'CAPPED' } });
    expect(a.extractCalls).toHaveLength(0);
    expect(a.calls.map((c) => c.name)).toEqual(['_clarify_file_reserve']);
  });
  it('the reservation errors or throws: 503 UNAVAILABLE, no extraction, nothing settled', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = rig({}, (n) => (n === '_clarify_file_reserve' ? { data: null, error: { code: '57014' } } : null));
    expect((await upload(a.d, pdf)).body).toMatchObject({ code: 'UNAVAILABLE' });
    const b = rig({ rpc: async () => { throw new Error('net'); } });
    expect((await upload(b.d, pdf)).status).toBe(503);
    for (const x of [a, b]) expect(x.extractCalls).toHaveLength(0);
    expect(of(a.calls, '_clarify_file_settle')).toHaveLength(0);
  });
  it('no extraction function configured: 503, and nothing is reserved', async () => {
    const a = rig({ extract: undefined });
    expect((await upload(a.d, pdf)).status).toBe(503);
    expect(a.calls).toHaveLength(0);
  });
  it('the provider answers 429 or 403: READING_LIMITED, settled at 0 (refused up front)', async () => {
    for (const status of [429, 403]) {
      const a = rig({ extract: async () => ({ response: null, status }) });
      expect(await upload(a.d, pdf)).toEqual({ status: 429, body: { error: 'I could not read that file', code: 'READING_LIMITED' } });
      expect(of(a.calls, '_clarify_file_settle')[0]!.args).toMatchObject({ p_reservation: RES, p_usd: 0 });
    }
  });
  it.each([[500], [0]])('the provider answers %i: READING_FAILED, charged the full reservation', async (status) => {
    const a = rig({ extract: async () => ({ response: null, status }) });
    expect(await upload(a.d, pdf)).toEqual({ status: 502, body: { error: 'I could not read that file', code: 'READING_FAILED' } });
    expect(of(a.calls, '_clarify_file_settle')[0]!.args).toMatchObject({ p_usd: 0.35 });
  });
  it('the extraction call throws: charged in full, a failed reading, the reservation settled', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = rig({ extract: async () => { throw new Error('boom'); } });
    expect((await upload(a.d, pdf)).status).toBe(502);
    expect(of(a.calls, '_clarify_file_settle')[0]!.args).toMatchObject({ p_reservation: RES, p_usd: 0.35 });
  });
  it('a 400 from the provider cost nothing: settled at 0', async () => {
    const a = rig({ extract: async () => ({ response: null, status: 400 }) });
    await upload(a.d, pdf);
    expect(of(a.calls, '_clarify_file_settle')[0]!.args).toMatchObject({ p_usd: 0 });
  });
  it('an answer with nothing readable: 422 UNREADABLE, charged what it used', async () => {
    const a = rig({ extract: async () => ({ response: reply(' '), status: 200 }) });
    expect((await upload(a.d, pdf)).body).toMatchObject({ code: 'UNREADABLE' });
    expect(of(a.calls, '_clarify_file_settle')[0]!.args.p_usd as number).toBeGreaterThan(0);
  });
  it('a settle that fails or throws does not lose the answer (the row stays reserved: counted in full)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const a = rig({}, (n) => (n === '_clarify_file_settle' ? { data: null, error: { code: '40001' } } : null));
    expect((await upload(a.d, pdf)).status).toBe(200);
    const b = rig({}, (n) => { if (n === '_clarify_file_settle') throw new Error('net'); return null; });
    expect((await upload(b.d, pdf)).status).toBe(200);
  });
  it.each([
    ['photo.png', 'image/png'], ['a.jpg', 'image/jpeg'], ['a.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['a.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  ])('%s is an extraction kind', async (name, type) => {
    const a = rig();
    expect((await upload(a.d, { name, type, content: new Uint8Array([1]) })).status).toBe(200);
    expect(of(a.calls, '_clarify_file_reserve')).toHaveLength(1);
  });
  it('logs no text, name or byte, on success or failure', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await upload(rig().d, { name: 'secret-name.pdf', type: 'application/pdf', content: new Uint8Array([1]) });
    await upload(rig({ extract: async () => { throw new Error(SECRET); } }).d, { name: 'secret-name.pdf', type: 'application/pdf', content: new Uint8Array([1]) });
    await upload(rig({}, (n) => (n === '_clarify_file_settle' ? { data: null, error: { code: '40001' } } : null)).d, pdf);
    const all = JSON.stringify([...log.mock.calls, ...err.mock.calls]);
    expect(all).not.toContain('secret-name');
    expect(all).not.toContain('Anna told me');
    expect(err.mock.calls.length).toBeGreaterThan(0); // the probe saw output at all
  });
});
