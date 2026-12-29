/** P1945 D15: what the translation tool takes from the last reader, and what counts as a name and as too long. */
import { describe, expect, it } from 'vitest';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';
// @ts-expect-error a plain script without types
import { checkTranslation, looksWrong, tooLong } from '../../scripts/i18n/message-check.mjs';
// @ts-expect-error a plain script without types
import { fixIn, judge, readAnswer, readFixes, readPrompt, settlePrompt, translatePrompt } from '../../scripts/i18n/translate-lib.mjs';

describe('the last reader of a translation', () => {
  it('keeps or replaces; an unclear answer is never taken for a yes', () => {
    expect(['KEEP', 'keep.', ' KEEP '].map(fixIn)).toEqual(['', '', '']);
    expect(fixIn('FIX: Rufe ausschalten')).toBe('Rufe ausschalten');
    for (const odd of [undefined, '', 'Fine', 'FIX:', 'KEEP it but shorter']) expect(() => fixIn(odd)).toThrow('neither KEEP nor FIX');
  });

  it('is told the mark, the screen and the room, and only where there is one', () => {
    const items = [
      { id: 'a', message: 'Turn off calls', translation: 'วางสาย', origin: [['src/app/pages/chat/Mute.tsx', 3]], problems: ['read back, it says "End call"'] },
      { id: 'b', message: 'Save', translation: 'Änderungen speichern', long: true },
    ];
    const prompt: string = settlePrompt('th', items, { point: 'ข้อคิดเห็น' }, ['ClarityPledge']);
    const [marked, long] = JSON.parse(prompt.slice(prompt.lastIndexOf('\n\n[')));
    expect(marked).toMatchObject({ mark: 'read back, it says "End call"', about: 'pages/chat/Mute' });
    expect(marked).not.toHaveProperty('room');
    expect(long).toMatchObject({ room: 12 });
    expect(long).not.toHaveProperty('mark');
  });
});

describe('names and house words', () => {
  it('are told the same way to the translator, the second look and the full read', () => {
    const items = [{ id: 'a', message: 'Clarity Badge', translation: 'Clarity-Abzeichen' }];
    for (const prompt of [translatePrompt, settlePrompt, readPrompt].map((make) => make('de', items, { point: 'Aussage' }, ['WhatsApp']) as string)) {
      expect(prompt).toContain('"Clarity" is the brand and stays English');
      expect(prompt).toContain('WhatsApp');
      expect(prompt).toContain('- point = Aussage');
    }
  });

  it('refuses a name whose brand was translated, and leaves the word clarity alone', () => {
    const brand = '"Clarity" before a name such as Canvas or Badge is the brand and stays in English';
    expect(checkTranslation('Open your Clarity Canvas', 'Открой канвас ясности', 'ru')).toEqual([brand]);
    expect(checkTranslation('Open your Clarity Canvas', 'Открой свой Clarity-канвас', 'ru')).toEqual([]);
    expect(checkTranslation('Clarity Badge', 'Clarityバッジ', 'ja')).toEqual([]);
    expect(checkTranslation('Clarity is what you check', 'Ясность — это то, что ты проверяешь', 'ru')).toEqual([]);
  });
});

describe('reading an answer', () => {
  it('takes one object per line as one answer; from a cut one only what is whole, so the rest is asked for again', () => {
    expect(readAnswer('{"a": "1"}\n{"b": "2"}')).toEqual({ a: '1', b: '2' });
    expect(readAnswer('{"a": "1"}\n{"b": "2')).toEqual({ a: '1' });
    expect(() => readAnswer('no idea')).toThrow('no JSON');
  });

  it('joins the fixes of an answer given in pieces', () => {
    expect(readAnswer('{"read": 2, "fix": {"a": "1"}}\n{"read": 1, "fix": {"c": "3"}}')).toEqual({ read: 3, fix: { a: '1', c: '3' } });
  });

  it('is a full read only when every line was counted and only those lines were changed', () => {
    const lines = [{ id: 'a', message: 'by ', translation: 'von ' }, { id: 'b', message: 'Save', translation: 'Sichern' }];
    expect(readFixes(lines, { read: 2, fix: {} })).toEqual([]);
    expect(readFixes(lines, { read: 2, fix: { a: 'durch', b: 'Sichern' } })).toMatchObject([{ id: 'a', was: 'von ', translation: 'durch ' }]);
    const started = [{ id: 'a', message: 'started by ', translation: '開始者： ' }];
    expect(readFixes(started, { read: 1, fix: { a: '開始した人：' } })[0].translation).toBe('開始した人：');
    expect(() => readFixes(lines, { read: 1, fix: {} })).toThrow('it read 1 of 2 lines');
    expect(() => readFixes(lines, { read: 2, fix: { x: 'Y' } })).toThrow('not there: x');
    for (const fix of [null, undefined, 'none']) expect(() => readFixes(lines, { read: 2, fix })).toThrow('no "fix"');
  });
});

describe('the program check', () => {
  it('finds an English name inside text written without spaces, but not inside another word', () => {
    expect(checkTranslation('Open WhatsApp', 'WhatsAppを開く', 'ja', ['WhatsApp'])).toEqual([]);
    expect(checkTranslation('Open WhatsApp', '今すぐWhatsAppを開く', 'ja', ['WhatsApp'])).toEqual([]);
    expect(checkTranslation('Go Pro', 'GoPro', 'de', ['Pro'])).toEqual(['"Pro" stays in English']);
  });

  it('counts the letters that take room, not the marks above and below them', () => {
    expect(tooLong('Mute', 'ปิดเสียงทั้งหมดนะ')).toBe(true);
    expect(tooLong('Not now', 'ไม่ใช่ตอนนี้')).toBe(false); // 12 characters, 8 of them wide
    expect(tooLong('Not now', 'abcdefghijklmnopq')).toBe(true);
  });
});

describe('what the check refuses since the outside review', () => {
  const points = '{n, plural, one {# point} other {# points}}';
  it.each([
    ['a form that lost its number', points, '{n, plural, one {# Punkt} other {Punkte}}', 'de', 'lost its number (#) in other'],
    ['"one" without a number where it also stands for 21', points, '{n, plural, one {пункт} few {# пункта} many {# пунктов} other {# пункта}}', 'ru', 'in one'],
    ['the lost form for none', '{n, plural, =0 {No points} one {# point} other {# points}}', '{n, plural, one {# Punkt} other {# Punkte}}', 'de', 'lost the form =0'],
    ['a link without words', 'Read our <0>Terms</0>', 'Lies unsere AGB<0></0>', 'de', 'has no words in it'],
    ['a field drawn twice', 'I, <0/>, commit', 'Ich, <0/>, <0/> verspreche', 'de', '<0/> must stand there as often'],
    ['the brand hidden in the name of the app', 'ClarityPledge: open your Clarity Canvas', 'ClarityPledge: открой канвас ясности', 'ru', 'is the brand'],
    ['an answer to the program', 'Turn off calls', 'KEEP', 'de', 'an answer to the program'],
  ])('%s', (_what, english, translation, tag, why) => expect(checkTranslation(english, translation, tag).join('; ')).toContain(why));

  it.each([
    ['"one" without a number where it is only 1', points, '{n, plural, one {ein Punkt} other {# Punkte}}', 'de'],
    ['the number written as its name', points, '{n, plural, one {# Punkt} other {{n} Punkte}}', 'de'],
    ['no blank after a full-width colon', 'started by ', '開始した人：', 'ja'],
    ['a bold verb in two halves', 'I <0>turn off</0> calls', 'Ich <0>schalte</0> Anrufe <0>aus</0>', 'de'],
    ['a word that only begins like an answer', 'Keep', 'KEEPER', 'de'],
  ])('and still takes %s', (_what, english, translation, tag) => expect(checkTranslation(english, translation, tag)).toEqual([]));

  it('counts a Chinese, Japanese or Korean letter as two', () => {
    expect(tooLong('Save', '変更をすべて保存しますよ')).toBe(true);
    expect(tooLong('Save', '保存する')).toBe(false);
    expect(tooLong('{n, plural, one {# day} other {# days}}', '{n, plural, one {# dzień} few {# dni} many {# dni} other {# dnia}}')).toBe(false);
  });

  it('gives the last reader what stayed in English or lost most of its length', () => {
    expect(looksWrong('Turn off calls', 'Turn off calls')).toBe('it is still the English text');
    expect(looksWrong('WhatsApp {name}', 'WhatsApp {name}', ['WhatsApp'])).toBe('');
    expect(looksWrong('Everyone in this meeting can hear you now', 'Schalte')).toContain('a part may be missing');
    expect(looksWrong('Everyone in this meeting can hear you now', '现在会议里的所有人都能听到你')).toBe('');
    const { good } = judge('de', [{ id: 'a', message: 'Leave this group' }], { a: 'Leave this group' }, []);
    expect(good[0].look).toBe('it is still the English text');
  });
});

describe('the pledge a person signs', () => {
  it('has the words of the certificate in every language', () => {
    const files = import.meta.glob<Record<string, string>>('../locales/*.json', { eager: true, import: 'default' });
    // The same English sentence stands in five places, each with its own way to show the name.
    const places = ['I, <0/>, hereby', 'I, {signer}, hereby', 'I, <0>{name}</0>, hereby', 'I, <0>{displayName}</0>, hereby', 'I, {name}, hereby']
      .map((start) => `${start} commit to ${/[{<]/.test(start) && !['I, {name}, hereby'].includes(start) ? (start.includes('<0') ? '<1>everyone</1>' : '<0>everyone</0>') : 'everyone'}—including strangers, people I disagree with, and even those I dislike:`);
    expect(Object.keys(files)).toHaveLength(21);
    for (const [file, texts] of Object.entries(files)) {
      const said = places.map((english) => texts[generateMessageId(english)]);
      expect(said.every(Boolean), file).toBe(true);
      const plain = said.map((s) => s.replace(/<0\/>|\{\w+\}/, 'NAME').replace(/<\/?\d>/g, ''));
      expect(new Set(plain).size, `${file}: ${[...new Set(plain)].join(' | ')}`).toBe(1);
    }
  });
});
