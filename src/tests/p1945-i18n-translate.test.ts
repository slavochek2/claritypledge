/** P1945 A6: what the program refuses before a translation reaches a catalog. No model is called here. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain node module without types
import { checkTranslation, tooLong } from '../../scripts/i18n/message-check.mjs';
// @ts-expect-error plain node module without types
import { backPrompt, batches, judge, readAnswer, translatePrompt } from '../../scripts/i18n/translate-lib.mjs';
import { LANGUAGES } from '@/i18n/languages';

const problems = (en: string, tr: string, tag = 'ru', keep: string[] = []): string => checkTranslation(en, tr, tag, keep).join('; ');

describe('P1945 a translation keeps what the program needs', () => {
  it.each([
    ['plain', 'Close', 'Закрыть', 'ru'],
    ['moved placeholder and tag', '<0>{name}</0> left the call', 'Из звонка вышел(а) <0>{name}</0>', 'ru'],
    ['all four Russian forms', '{n, plural, one {# person} other {# people}}', '{n, plural, one {# человек} few {# человека} many {# человек} other {# человека}}', 'ru'],
    ['the one Thai form', '{n, plural, one {# person} other {# people}}', '{n, plural, other {# คน}}', 'th'],
    ['an exact-number form kept', '{n, plural, =0 {nobody} other {# people}}', '{n, plural, =0 {niemand} one {# Person} other {# Personen}}', 'de'],
    ['a self-closing tag', 'One<0/>two', 'Раз<0/>два', 'ru'],
    ['a kept name', 'Get Premium', 'Подключить Premium', 'ru'],
  ])('accepts: %s', (_w, en, tr, tag) => expect(problems(en, tr, tag, ['Premium'])).toBe(''));

  it.each([
    ['nothing', 'Close', '  ', 'empty'],
    ['a lost placeholder', '{name} left', 'Вышел', 'placeholders must be name'],
    ['a renamed placeholder', '{name} left', '{имя} вышел', 'not имя'],
    ['a lost tag', '<0>Log in</0> first', 'Сначала войди', 'tags must be 0'],
    ['a tag left open', '<0>Log in</0> first', 'Сначала <0>войди', 'not closed'],
    ['a missing plural form', '{n, plural, one {# person} other {# people}}', '{n, plural, one {# человек} other {# людей}}', 'missing few, many'],
    ['a plural written flat', '{n, plural, one {# person} other {# people}}', '{n} человек', 'is missing'],
    ['a form that lost its name', '{n, plural, one {{name} joined} other {{name} and # more joined}}', '{n, plural, one {Кто-то вошёл} few {{name} и ещё #} many {{name} и ещё #} other {{name} и ещё #}}', 'the form "one" of the plural of n lost {name}'],
    ['a lost number', '{n, plural, one {# person} other {# people}}', '{n, plural, one {человек} few {люди} many {люди} other {люди}}', 'lost its number'],
    ['broken syntax', '{name} left', '{name вышел', 'does not parse'],
    ['a translated key', '{who, select, me {You} other {They}}', '{who, select, я {Ты} other {Они}}', 'must keep the keys'],
    ['a translated plan name', 'Get Premium', 'Подключить Премиум', 'stays in English'],
    ['a lost blank', 'by ', 'от', 'a blank at the start or end'],
  ])('refuses: %s', (_w, en, tr, why) => expect(problems(en, tr, 'ru', ['Premium'])).toContain(why));

  it('flags a label the screens were not tested for, never a sentence', () => {
    expect(tooLong('Leave', 'Den Anruf jetzt verlassen')).toBe(true);
    expect(tooLong('Leave', 'Verlassen')).toBe(false);
    expect(tooLong('You have been alone in this meeting for 20 minutes.', 'x'.repeat(200))).toBe(false);
  });
});

describe('P1945 talking to the models', () => {
  const items = [{ id: 'a', message: 'Close', origin: [['src/app/pages/chat/call/CallBar.tsx']] }, { id: 'b', message: '{name} left' }];
  it('asks again for what is missing or broken, with the reason', () => {
    const r = judge('ru', items, { b: 'вышел' }, []);
    expect(r.good).toEqual([]);
    expect(r.again.map((m: { problems: string[] }) => m.problems[0])).toEqual(['no answer for this id', 'placeholders must be name, not none']);
    expect(translatePrompt('ru', r.again, {}, [])).toContain('placeholders must be name');
  });
  it('gives every language its plural forms and its way to speak to people, and tells the reader back nothing', () => {
    for (const { tag } of LANGUAGES.slice(1)) {
      const p = translatePrompt(tag, items, { point: 'X' }, ['Premium']);
      expect(p, tag).toContain(new Intl.PluralRules(tag).resolvedOptions().pluralCategories.join(', '));
      expect(p, tag).not.toContain('the informal form');
    }
    expect(backPrompt('ru', [{ id: 'a', message: 'Close', translation: 'Закрыть' }])).not.toContain('Close');
  });
  it('cuts batches by size and loses none', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ id: String(i), message: 'x'.repeat(100) }));
    const cut = batches(many);
    expect(cut.flat()).toEqual(many);
    expect(Math.max(...cut.map((b: { message: string }[]) => b.reduce((n, m) => n + m.message.length, 0)))).toBeLessThanOrEqual(6000);
  });
  it('reads JSON inside a fence and refuses anything else', () => {
    expect(readAnswer('```json\n{"a":"b"}\n```')).toEqual({ a: 'b' });
    expect(() => readAnswer('Sorry, I cannot.')).toThrow('no JSON');
  });
});
