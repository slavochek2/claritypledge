/**
 * P1632 section 5: the upload reader. A text file is decoded, a PDF/image/Office file goes through one extraction call, the start is kept and the end
 * cut at the stored cap, and the reading cost is reported. Nothing is stored here: the reader returns text and a price.
 */
import { describe, it, expect, vi } from 'vitest';
import { CLARIFY_EXTRACT_MAX_USD, extractionUsd, keepStart, readClarifyFile, type Extractor, type UploadedFile } from '../../supabase/functions/clarify-draft/clarify-file-read';
import { EXTRACT_MAX_USD } from '../../supabase/functions/_shared/canvas-handlers';
import { MAX_STORED_TEXT_CHARS } from '../../supabase/functions/_shared/canvas-material';

const file = (name: string, content: string | Uint8Array, type = '', size?: number): UploadedFile => {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return { name, type, size: size ?? bytes.length, bytes: async () => bytes };
};
const reply = (text: string, usage = { promptTokenCount: 1000, candidatesTokenCount: 500 }) => ({ candidates: [{ content: { parts: [{ text }] } }], usageMetadata: usage });
const never: Extractor = async () => { throw new Error('no extraction for a text file'); };

describe('reading a text file', () => {
  it('decodes it, costs nothing, and calls no model (CONTROL)', async () => {
    const r = await readClarifyFile(file('notes.md', 'Anna: hi\nBob: hello'), never);
    expect(r).toEqual({ ok: true, name: 'notes.md', text: 'Anna: hi\nBob: hello', truncated: false, total: 19, usd: 0 });
  });
  it('keeps the START and cuts the END at the cap, and says how long it was', async () => {
    const text = 'a'.repeat(MAX_STORED_TEXT_CHARS) + 'TAIL'.repeat(10);
    const r = await readClarifyFile(file('big.txt', text), never);
    expect(r).toMatchObject({ ok: true, truncated: true, total: MAX_STORED_TEXT_CHARS + 40 });
    if (r.ok) { expect(Array.from(r.text)).toHaveLength(MAX_STORED_TEXT_CHARS); expect(r.text).not.toContain('TAIL'); expect(r.text.startsWith('aaa')).toBe(true); }
  });
  it('exactly at the cap is not a cut; a path and control characters leave the label', async () => {
    expect(await readClarifyFile(file('a.txt', 'a'.repeat(MAX_STORED_TEXT_CHARS)), never)).toMatchObject({ truncated: false, total: MAX_STORED_TEXT_CHARS });
    expect(await readClarifyFile(file('C:\\x\\y/z\u0007.txt', 'hello'), never)).toMatchObject({ name: 'z .txt' });
  });
  it('NULs are dropped; a file of nothing is unreadable', async () => {
    expect(keepStart('a\u0000b\u0000')).toEqual({ text: 'ab', truncated: false, total: 2 });
    expect(await readClarifyFile(file('e.txt', '  \u0000 \n'), never)).toEqual({ ok: false, code: 'unreadable', usd: 0 });
  });
  it('a type that is not accepted, or a file over 8 MB, is refused before any byte is read', async () => {
    const bytes = vi.fn(async () => new Uint8Array(1));
    expect(await readClarifyFile({ name: 'a.mp3', type: 'audio/mpeg', size: 10, bytes }, never)).toEqual({ ok: false, code: 'unsupported', usd: 0 });
    expect(await readClarifyFile({ name: 'a.txt', type: 'text/plain', size: 8 * 1024 * 1024 + 1, bytes }, never)).toEqual({ ok: false, code: 'too_large', usd: 0 });
    expect(bytes).not.toHaveBeenCalled();
  });
});

describe('reading a PDF, image, Word or PowerPoint file', () => {
  const transcript = 'Anna: I was fired in March.\nBob: that is hard.';
  it('one extraction call carries the bytes; the text and its real cost come back (CONTROL)', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const r = await readClarifyFile(file('talk.pdf', new Uint8Array([1, 2, 3]), 'application/pdf'), async (req) => { seen.push(req); return { response: reply(transcript), status: 200 }; });
    expect(seen).toHaveLength(1);
    expect(JSON.stringify(seen[0])).toContain('application/pdf');
    expect(JSON.stringify(seen[0])).toContain(btoa(String.fromCharCode(1, 2, 3)));
    expect(r).toMatchObject({ ok: true, name: 'talk.pdf', text: transcript, truncated: false, total: transcript.length });
    expect(r.ok && r.usd).toBeGreaterThan(0);
    expect(r.ok && r.usd).toBeLessThan(CLARIFY_EXTRACT_MAX_USD);
  });
  it('a long extraction is cut the same way', async () => {
    const r = await readClarifyFile(file('a.docx', new Uint8Array([1])), async () => ({ response: reply('w'.repeat(MAX_STORED_TEXT_CHARS + 5)), status: 200 }));
    expect(r).toMatchObject({ ok: true, truncated: true, total: MAX_STORED_TEXT_CHARS + 5 });
  });
  it('429 / 403 is the provider cap, charged nothing (refused up front)', async () => {
    for (const status of [429, 403]) expect(await readClarifyFile(file('a.pdf', new Uint8Array([1])), async () => ({ response: null, status }))).toEqual({ ok: false, code: 'capped', usd: 0 });
  });
  it('a failed service (500 or no answer) may have run: the reservation is charged; a 400 costs nothing', async () => {
    for (const status of [500, 0]) expect(await readClarifyFile(file('a.pdf', new Uint8Array([1])), async () => ({ response: null, status }))).toEqual({ ok: false, code: 'extract_failed', usd: CLARIFY_EXTRACT_MAX_USD });
    expect(await readClarifyFile(file('a.pdf', new Uint8Array([1])), async () => ({ response: null, status: 400 }))).toEqual({ ok: false, code: 'extract_failed', usd: 0 });
  });
  it('an answer with nothing in it is unreadable and still charged its usage', async () => {
    const r = await readClarifyFile(file('a.png', new Uint8Array([1])), async () => ({ response: reply('  '), status: 200 }));
    expect(r).toMatchObject({ ok: false, code: 'unreadable' });
    expect(!r.ok && r.usd).toBeGreaterThan(0);
  });
  it('the price rule is the canvas one: same reservation constant, usage when known', () => {
    expect(CLARIFY_EXTRACT_MAX_USD).toBe(EXTRACT_MAX_USD);
    expect(extractionUsd({}, 200)).toBe(CLARIFY_EXTRACT_MAX_USD);
  });
});
