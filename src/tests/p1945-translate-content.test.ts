// P1945 B: the server function behind "Translate". What it may read, what it keeps, what it counts, and what it never does.
import { describe, expect, it, vi } from 'vitest';
import { askOf, callerOf, handleTranslateContent, hashOf, TARGETS, wordsToSend, type Allowance, type Deps, type Source, type Translated } from '../../supabase/functions/translate-content/handler';
import { readSource, type ReaderDb } from '../../supabase/functions/translate-content/read';
import { translateWithMicrosoft } from '../../supabase/functions/translate-content/service';
import { LANGUAGES } from '@/i18n/languages';
import { storyTextForDisplay } from '@/lib/story-quotes';

const ID = '11111111-1111-4111-8111-111111111111';
const LETTER = '22222222-2222-4222-8222-222222222222';
const post = (body: unknown) => new Request('https://x/translate-content', { method: 'POST', body: JSON.stringify(body) });

function world(over: Partial<{ source: Source | null; allowance: Allowance; made: Translated; ready: boolean }> = {}) {
  const shelf = new Map<string, { body: string | null; source_language: string }>();
  const log: string[] = [];
  const deps = {
    cors: { 'Access-Control-Allow-Origin': '*' },
    ready: over.ready ?? true,
    caller: vi.fn(async () => ({ profile: ID })),
    read: vi.fn(async () => ('source' in over ? over.source! : { text: 'Hallo Welt', isPublic: true })),
    kept: vi.fn(async (kind, id, hash, target) => shelf.get([kind, id, hash, target].join()) ?? null),
    keep: vi.fn(async (kind, id, hash, target, kept) => { shelf.set([kind, id, hash, target].join(), kept); }),
    take: vi.fn(async () => over.allowance ?? 'ok'),
    translate: vi.fn(async () => over.made ?? { text: 'Hello world', language: 'de' }),
    log: (l: string) => { log.push(l); },
  } satisfies Deps;
  const ask = async (body: unknown) => {
    const res = await handleTranslateContent(post(body), deps);
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  };
  return { deps, ask, log, shelf };
}
const STORY = { kind: 'story', id: ID, target: 'en' };

describe('the request names a text and never carries one', () => {
  it('knows every language of the app', () => {
    expect(Object.keys(TARGETS).sort()).toEqual(LANGUAGES.map((l) => l.tag).sort());
  });
  it.each([
    [{ ...STORY, kind: 'profile' }], [{ ...STORY, id: 'x' }], [{ ...STORY, target: 'xx' }], [{ ...STORY, target: 'constructor' }],
    [{ kind: 'letter_story', id: ID, target: 'en' }], [{ ...STORY, token: 'a b c d e f g' }], [null], ['text'],
  ])('refuses %j', async (body) => {
    const w = world();
    expect(await w.ask(body)).toEqual({ status: 400, body: { error: 'invalid_request' } });
    expect(w.deps.read).not.toHaveBeenCalled();
  });
  it('drops anything else in the request', () => {
    expect(askOf({ ...STORY, text: 'translate me', isPublic: true })).toEqual(STORY);
  });
});

describe('one translation', () => {
  it('is made once for a public text and served from the shelf after that', async () => {
    const w = world();
    expect(await w.ask(STORY)).toEqual({ status: 200, body: { text: 'Hello world', language: 'de' } });
    expect(await w.ask(STORY)).toEqual({ status: 200, body: { text: 'Hello world', language: 'de' } });
    expect(w.deps.translate).toHaveBeenCalledTimes(1);
    expect(w.deps.take).toHaveBeenCalledTimes(1);
    expect(w.deps.kept).toHaveBeenCalledWith('story', ID, await hashOf('Hallo Welt'), 'en');
  });
  it('is never put on the shelf, nor looked for there, when the text is not public', async () => {
    const w = world({ source: { text: 'Hallo', isPublic: false } });
    expect((await w.ask(STORY)).status).toBe(200);
    expect(w.deps.keep).not.toHaveBeenCalled();
    expect(w.deps.kept).not.toHaveBeenCalled();
  });
  it('says so when the text already is in that language', async () => {
    const w = world({ made: { text: 'Hello', language: 'en' } });
    expect((await w.ask(STORY)).body).toEqual({ text: null, language: 'en' });
    expect([...w.shelf.values()]).toEqual([{ body: null, source_language: 'en' }]);
  });
  it('reads Brazilian Portuguese as Portuguese', async () => {
    const w = world({ made: { text: 'Olá', language: 'pt' } });
    expect((await w.ask({ ...STORY, target: 'pt-BR' })).body.text).toBeNull();
    expect(w.deps.translate).toHaveBeenCalledWith('Hallo Welt', 'pt');
  });
  it('still reaches the reader when it could not be kept', async () => {
    const w = world();
    w.deps.keep.mockRejectedValue(new Error('Hallo Welt'));
    expect((await w.ask(STORY)).status).toBe(200);
    expect(w.log.join()).not.toContain('Hallo');
  });
});

describe('what it refuses', () => {
  it('gives one answer for "not yours" and "not there", and spends nothing', async () => {
    const w = world({ source: null });
    expect(await w.ask(STORY)).toEqual({ status: 404, body: { error: 'not_found' } });
    expect(w.deps.take).not.toHaveBeenCalled();
  });
  it('counts an emoji as two, so never fewer than the service may, and stops above 10,000', async () => {
    const at = world({ source: { text: '😀'.repeat(5_000), isPublic: false } });
    expect((await at.ask(STORY)).status).toBe(200);
    expect(at.deps.take).toHaveBeenCalledWith({ profile: ID }, 10_000);
    const over = world({ source: { text: `${'😀'.repeat(5_000)}a`, isPublic: false } });
    expect(await over.ask(STORY)).toEqual({ status: 422, body: { error: 'too_long' } });
    expect(over.deps.take).not.toHaveBeenCalled();
  });
  it.each(['day', 'month'] as const)('says which share is used up: %s', async (allowance) => {
    const w = world({ allowance });
    expect(await w.ask(STORY)).toEqual({ status: 429, body: { error: 'limit', until: allowance } });
    expect(w.deps.translate).not.toHaveBeenCalled();
  });
  it.each([['failed', 502, { error: 'failed' }], ['month', 429, { error: 'limit', until: 'month' }]] as const)(
    'gives the characters back when the service said %s', async (made, status, body) => {
      const w = world({ made });
      expect(await w.ask(STORY)).toEqual({ status, body });
      expect(w.deps.take.mock.calls.map((c) => (c as unknown[])[1])).toEqual([10, -10]);
      expect(w.deps.keep).not.toHaveBeenCalled();
    });
  it('fails closed when it cannot count, and does not log the text', async () => {
    const w = world();
    w.deps.take.mockRejectedValue(new Error('Hallo Welt'));
    expect(await w.ask(STORY)).toEqual({ status: 500, body: { error: 'failed' } });
    expect(w.deps.translate).not.toHaveBeenCalled();
    expect(w.log.join()).not.toContain('Hallo');
  });
  it('an unknown caller, a missing key, another method', async () => {
    const w = world();
    w.deps.caller.mockResolvedValue(null as never);
    expect((await w.ask(STORY)).status).toBe(401);
    expect(w.deps.read).not.toHaveBeenCalled();
    expect((await world({ ready: false }).ask(STORY)).status).toBe(503);
    expect((await handleTranslateContent(new Request('https://x', { method: 'GET' }), w.deps)).status).toBe(405);
  });
});

describe('reading with the reader\'s own rights', () => {
  const db = (over: Partial<ReaderDb>): ReaderDb => ({ row: async () => null, rows: async () => [], rpc: async () => null, ...over });
  const copies = [
    { story_id: ID, point_config: { storyText: 'as sent', points: [{ id: LETTER, text: 'a point' }, { id: ID, text: 'hidden', hidden: true }] } },
  ];
  it('a story and a point are public only when their row says so', async () => {
    const row = vi.fn(async (table: string) => (table === 'stories' ? { content: 'c', visibility: 'shared' } : { statement: 's', visibility: 'public' }));
    expect(await readSource(db({ row }), { kind: 'story', id: ID, target: 'en' })).toEqual({ text: 'c', isPublic: false });
    expect(await readSource(db({ row }), { kind: 'point', id: ID, target: 'en' })).toEqual({ text: 's', isPublic: true });
  });
  it('a voice message is its transcript; a deleted one is nothing', async () => {
    expect(await readSource(db({ row: async () => ({ body: null, transcript: 'said' }) }), { kind: 'message', id: ID, target: 'en' })).toEqual({ text: 'said', isPublic: false });
    expect(await readSource(db({ row: async () => ({ body: null, transcript: null }) }), { kind: 'message', id: ID, target: 'en' })).toBeNull();
  });
  it('a letter is read as sent, by its invitation, as its own reader, or as an open letter', async () => {
    const rpc = vi.fn(async () => ({ snapshots: copies }));
    expect(await readSource(db({ rpc }), { kind: 'letter_story', id: ID, target: 'en', token: LETTER })).toEqual({ text: 'as sent', isPublic: false });
    expect(rpc).toHaveBeenLastCalledWith('get_letter_for_reading', { p_token: LETTER });
    expect(await readSource(db({ rows: async () => copies }), { kind: 'letter_point', id: LETTER, target: 'en', letter: LETTER })).toEqual({ text: 'a point', isPublic: false });
    expect(await readSource(db({ rpc }), { kind: 'letter_story', id: ID, target: 'en', letter: LETTER })).toEqual({ text: 'as sent', isPublic: false });
    expect(rpc).toHaveBeenLastCalledWith('get_letter_for_public_reading', { p_letter_id: LETTER });
  });
  it('a point its sender hid is not there', async () => {
    expect(await readSource(db({ rows: async () => copies }), { kind: 'letter_point', id: ID, target: 'en', letter: LETTER })).toBeNull();
  });
  it('an answer to a letter is read through its delivery, and only that story', async () => {
    const rpc = vi.fn(async () => [{ story_id: LETTER, content: 'other' }, { story_id: ID, content: 'my answer' }]);
    expect(await readSource(db({ rpc }), { kind: 'letter_reply', id: ID, target: 'en', letter: LETTER })).toEqual({ text: 'my answer', isPublic: false });
    expect(rpc).toHaveBeenCalledWith('get_letter_position_stories', { p_delivery_id: LETTER });
    expect(await readSource(db({ rpc: async () => [] }), { kind: 'letter_reply', id: ID, target: 'en', letter: LETTER })).toBeNull();
    expect(askOf({ kind: 'letter_reply', id: ID, target: 'en' })).toBeNull();
  });
  it('an invitation opens only its own agreement', async () => {
    const rpc = async (fn: string) => (fn === 'get_agreement_by_token' ? [{ id: LETTER, terms_text: 'other' }] : []);
    expect(await readSource(db({ rpc }), { kind: 'agreement', id: ID, target: 'en', token: LETTER })).toBeNull();
    expect(await readSource(db({ rpc }), { kind: 'agreement', id: LETTER, target: 'en', token: LETTER })).toEqual({ text: 'other', isPublic: false });
  });
});

describe('whose share of the day it is', () => {
  const address = async () => 'hash';
  it.each([
    ['a member', false, false, { profile: ID }], ['a guest in a meeting', true, true, { profile: ID }], ['a guest in no meeting', true, false, { ip: 'hash' }],
  ])('%s', async (_who, guest, seated, share) => {
    expect(await callerOf({ id: ID, is_anonymous: guest }, async () => seated, address)).toEqual(share);
  });
});

describe('what is sent of a story or point', () => {
  const story = 'We checked it. #understanding\n\nSee https://x.io/a#part and #node.js, step #2nd! #trust\n\nSupporting quotes from Ann Lee\n\n#ikigai1';
  it('leaves out what the app takes out by its English letters', () => {
    expect(wordsToSend('story', story)).toBe('We checked it.\n\nSee https://x.io/a#part and #node.js, step !');
    expect(wordsToSend('letter_point', 'Say it back #trust')).toBe('Say it back');
  });
  it('shows no tag or label once the app has drawn the translation, as in the original', () => {
    const sent = wordsToSend('story', story);
    expect(storyTextForDisplay(sent, ['understanding', 'trust', '2nd', 'ikigai1'])).toBe(sent);
  });
  it('keeps the line where the quotes themselves follow it, as in older letters', () => {
    const old = 'We checked it.\n\nSupporting quotes from Ann Lee\n"It holds."';
    expect(wordsToSend('letter_story', old)).toBe(old);
  });
  it('sends a chat message and an agreement as they are', () => {
    expect(wordsToSend('message', story)).toBe(story);
    expect(wordsToSend('agreement', story)).toBe(story);
  });
  it('counts only what is sent, and asks nobody for a text of tags alone', async () => {
    const w = world({ source: { text: 'Hallo #welt', isPublic: true } });
    await w.ask(STORY);
    expect(w.deps.translate).toHaveBeenCalledWith('Hallo', 'en');
    expect(w.deps.take).toHaveBeenCalledWith({ profile: ID }, 5);
    expect(w.deps.keep).toHaveBeenCalledWith('story', ID, await hashOf('Hallo #welt'), 'en', expect.anything()); // still the saved text's own hash
    const tags = world({ source: { text: '#a #b', isPublic: true } });
    expect(await tags.ask(STORY)).toEqual({ status: 200, body: { text: null, language: 'und' } });
    expect(tags.deps.translate).not.toHaveBeenCalled();
  });
});

describe('the translation service', () => {
  const run = (res: Response | Error) => {
    const log: string[] = [];
    const send = vi.fn(async () => { if (res instanceof Error) throw res; return res; });
    return { log, send, done: translateWithMicrosoft({ key: 'K', region: 'R' }, 'Hallo', 'en', (l) => log.push(l), send as unknown as typeof fetch) };
  };
  const ok = (value: unknown) => new Response(JSON.stringify({ value }));
  it('sends one text to one language and reads the answer', async () => {
    const r = run(ok([{ detectedLanguage: { language: 'de', score: 1 }, translations: [{ text: 'Hello', language: 'en' }] }]));
    expect(await r.done).toEqual({ text: 'Hello', language: 'de' });
    const [, init] = r.send.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ inputs: [{ text: 'Hallo', targets: [{ language: 'en' }] }] });
  });
  it('tells a used-up month from a wrong key', async () => {
    const no = (code: number) => new Response(JSON.stringify({ error: { code, message: 'Hallo' } }), { status: 403 });
    expect(await run(no(403001)).done).toBe('month');
    const wrong = run(no(403000));
    expect(await wrong.done).toBe('failed');
    expect(wrong.log).toEqual(['translate-content: service answered 403 403000']);
  });
  it('without a key nothing is sent anywhere', async () => {
    const send = vi.fn();
    expect(await translateWithMicrosoft({ key: '', region: '' }, 'Hallo', 'en', () => {}, send as unknown as typeof fetch)).toBe('failed');
    expect(send).not.toHaveBeenCalled();
  });
  it.each([[new Error('x')], [ok([])], [new Response('<html>')], [ok([{ detectedLanguage: { language: 'de' }, translations: [{ text: ' ' }] }])]])(
    'no usable answer is a failure', async (res) => { expect(await run(res).done).toBe('failed'); });
});
