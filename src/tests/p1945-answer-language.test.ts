// P1945 Part C: an AI answer in the language its reader uses the app in. English readers' requests stay exactly as they were.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { inLanguageOf, LANGUAGE_NAMES, languageNote, languageNoteReader, withLanguageNote } from '../../supabase/functions/_shared/answer-language';
import { LANGUAGES, SOURCE_LANGUAGE } from '@/i18n/languages';

const ME = '11111111-1111-4111-8111-111111111111';
const says = (data: unknown) => vi.fn(async () => ({ data, error: null }));

describe('the language note', () => {
  it('knows every language of the app but English', () => {
    expect(Object.keys(LANGUAGE_NAMES).sort()).toEqual(LANGUAGES.map((l) => l.tag).filter((t) => t !== SOURCE_LANGUAGE).sort());
  });
  it.each(['en', null, undefined, '', 'xx', 'constructor'])('says nothing for %s', (l) => { expect(languageNote(l)).toBeNull(); });
  it('names the language, and lets the conversation win', () => {
    expect(languageNote('ru')).toContain('uses the app in Russian');
    expect(languageNote('ru')).toContain('are in another language, write in that language instead');
  });
  it('goes after the rules and changes nothing else', () => {
    const request = { systemInstruction: { parts: [{ text: 'RULES' }, { text: 'MORE' }] }, contents: ['c'] };
    expect(withLanguageNote(request, 'NOTE')).toEqual({ systemInstruction: { parts: [{ text: 'RULES\n\nNOTE' }, { text: 'MORE' }] }, contents: ['c'] });
    expect(request.systemInstruction.parts[0]!.text).toBe('RULES');
  });
  it('reads the profile of that one person', async () => {
    const rpc = says({ [ME]: 'th' });
    expect(await languageNoteReader(rpc)(ME)).toContain('Thai');
    expect(rpc).toHaveBeenCalledWith('languages_of', { p_ids: [ME] });
  });
  it('an unanswered or failed lookup is English, not a lost answer', async () => {
    expect(await languageNoteReader(says(null))(ME)).toBeNull();
    expect(await languageNoteReader(async () => { throw new Error('down'); })(ME)).toBeNull();
  });
  it('is read once for a run, and only when a request goes out', async () => {
    const note = vi.fn(async () => 'NOTE');
    const on = inLanguageOf(note, ME);
    expect(note).not.toHaveBeenCalled();
    const request = { systemInstruction: { parts: [{ text: 'RULES' }] } };
    expect((await on(request)).systemInstruction.parts[0]!.text).toBe('RULES\n\nNOTE');
    await on(request);
    expect(note).toHaveBeenCalledTimes(1);
  });
  it('an English reader\'s request is the very same object', async () => {
    const request = { systemInstruction: { parts: [{ text: 'RULES' }] } };
    expect(await inLanguageOf(async () => null, ME)(request)).toBe(request);
    expect(await inLanguageOf(undefined, ME)(request)).toBe(request);
  });
});

describe('who is wired to it', () => {
  it.each([['mirror-reply', 'mirror-reply/handler.ts'], ['clarify-draft', 'clarify-draft/handler.ts'], ['canvas-draft', '_shared/canvas-run.ts']])('%s', (name, runner) => {
    const index = readFileSync(`supabase/functions/${name}/index.ts`, 'utf8');
    // every place that hands over a model hands over the language too
    expect(index.match(/languageNote: languageNoteReader\(/g)?.length).toBe(name === 'canvas-draft' ? 2 : 1);
    expect(readFileSync(`supabase/functions/${runner}`, 'utf8')).toContain('inLanguageOf(');
  });
});
