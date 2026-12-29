import { memo, useEffect } from 'react';
import { act, render, screen } from '@testing-library/react';
import { t, msg, plural } from '@lingui/core/macro';
import { Plural, Trans, useLingui } from '@lingui/react/macro';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { copyOf } from '@/i18n/copy';
import { uiLocale } from '@/i18n/format';
import { i18n } from '@/i18n/i18n';
import { LANGUAGES, detectLanguage, normaliseLanguage } from '@/i18n/languages';

const english = () => i18n.loadAndActivate({ locale: 'en', messages: {} });
/** A catalog keyed the way the build keys it: by the id the macro made. */
const show = (locale: string, pairs: [{ id: string }, string][]) =>
  act(() => i18n.loadAndActivate({ locale, messages: Object.fromEntries(pairs.map(([d, text]) => [d.id, text])) }));

afterEach(() => act(english));

describe('P1945 the words of a component', () => {
  it('shows the English in the code, with no provider and no catalog', () => {
    render(<Trans>Start call</Trans>);
    expect(screen.getByText('Start call')).toBeInTheDocument();
  });

  it('changes in place: memoised, not remounted', () => {
    const mounted = vi.fn();
    const Card = memo(function Card({ name }: { name: string }) {
      const { t } = useLingui();
      useEffect(() => mounted(), []);
      return <button title={t`Close`}><Trans>{name} is <b>speaking</b></Trans></button>;
    });
    render(<Card name="Ann" />);
    show('ru', [[msg`Close`, 'Закрыть'], [msg({ message: '{name} is <0>speaking</0>' }), '<0>Говорит</0> {name}']]);
    const button = screen.getByRole('button', { name: 'Говорит Ann' });
    expect(button).toHaveAttribute('title', 'Закрыть');
    expect(button.querySelector('b')).toHaveTextContent('Говорит');
    expect(mounted).toHaveBeenCalledTimes(1);
  });

  it('shows English for a message the language does not have, never a key', () => {
    render(<Trans>Leave the call</Trans>);
    show('ru', []);
    expect(screen.getByText('Leave the call')).toBeInTheDocument();
  });

  it('uses the language’s own plural forms', () => {
    const n = 3;
    render(<Plural value={n} one="# person" other="# people" />);
    expect(screen.getByText('3 people')).toBeInTheDocument();
    const id = msg({ message: plural(n, { one: '# person', other: '# people' }) });
    show('ru', [[id, '{n, plural, one {# человек} few {# человека} many {# человек} other {# человека}}']]);
    expect(screen.getByText('3 человека')).toBeInTheDocument();
  });
});

describe('P1945 copyOf', () => {
  const COPY = copyOf(() => ({
    close: t`Close`,
    joined: (name: string) => t`${name} joined`,
    ends: { full: t`This call is full.` },
  }));
  const LIST = copyOf(() => [t`Close`, 'x']);

  it('follows the language at every depth, through functions and lists', () => {
    expect([COPY.close, COPY.joined('Ann'), COPY.ends.full, LIST[0]]).toEqual(['Close', 'Ann joined', 'This call is full.', 'Close']);
    show('de', [[msg`Close`, 'Schließen'], [msg({ message: '{name} joined' }), '{name} ist dabei'], [msg`This call is full.`, 'Der Anruf ist voll.']]);
    expect([COPY.close, COPY.joined('Ann'), COPY.ends.full, LIST[0]]).toEqual(['Schließen', 'Ann ist dabei', 'Der Anruf ist voll.', 'Schließen']);
  });

  it('is otherwise an ordinary object or list', () => {
    expect(Object.keys(COPY)).toEqual(['close', 'joined', 'ends']);
    expect({ ...COPY }.close).toBe('Close');
    expect('close' in COPY).toBe(true);
    expect(Array.isArray(LIST)).toBe(true);
    expect(LIST.map((s) => s.length)).toEqual([5, 1]);
    expect([...LIST]).toEqual(['Close', 'x']);
    expect(JSON.stringify(LIST)).toBe('["Close","x"]');
    expect(COPY.ends).toBe(COPY.ends);
  });
});

describe('P1945 dates and numbers', () => {
  const day = new Date('2026-12-28T12:00:00Z');
  it('leaves each English variant as it was and follows any other language', () => {
    const say = (en?: 'en-GB') => day.toLocaleDateString(uiLocale(en), { month: 'long', day: 'numeric', timeZone: 'UTC' });
    expect([say(), say('en-GB')]).toEqual(['December 28', '28 December']);
    show('de', []);
    expect([say(), say('en-GB')]).toEqual(['28. Dezember', '28. Dezember']);
  });
  it('keeps the device’s own English, and never shows another language’s date in English text', () => {
    const on = (device: string) => { vi.spyOn(navigator, 'language', 'get').mockReturnValue(device); return uiLocale('device'); };
    // Hidden: every date reads as it does on the live site, in the device's own way.
    expect(['en-AU', 'ru-RU'].map(on)).toEqual([undefined, undefined]);
    localStorage.setItem('cp_languages_preview', '1');
    expect(['en-AU', 'en', 'ru-RU', ''].map(on)).toEqual(['en-AU', 'en', 'en-US', 'en-US']);
    show('de', []);
    expect(on('en-AU')).toBe('de');
    localStorage.removeItem('cp_languages_preview');
    vi.restoreAllMocks();
  });
});

describe('P1945 the reader’s language', () => {
  it('maps old, regional and script codes to our tags', () => {
    const cases: [string, string | null][] = [
      ['in', 'id'], ['tl-PH', 'fil'], ['zh-TW', 'zh-Hans'], ['zh', 'zh-Hans'], ['de-AT', 'de'], ['pt-PT', 'pt-BR'], ['ru_RU', 'ru'],
      ['ar', null], ['', null], ['constructor', null],
    ];
    for (const [raw, tag] of cases) expect([raw, normaliseLanguage(raw)]).toEqual([raw, tag]);
  });
  it('takes the first language of the list we have, else English', () => {
    expect(detectLanguage(['ar', 'fr-CA', 'en'])).toBe('fr');
    expect(detectLanguage(['en-US', 'ru'])).toBe('en');
    expect(detectLanguage(['he'])).toBe('en');
  });
  it('has one row per tag, and every tag is a real one', () => {
    expect(new Set(LANGUAGES.map((l) => l.tag)).size).toBe(LANGUAGES.length);
    expect(Intl.PluralRules.supportedLocalesOf(LANGUAGES.map((l) => l.tag))).toHaveLength(LANGUAGES.length);
  });
});

describe('P1945 the language of this device', () => {
  // A fresh store per test: it remembers the last language asked for.
  const store = async () => {
    vi.resetModules();
    return import('@/i18n/language-store');
  };
  const browser = (...languages: string[]) => vi.spyOn(navigator, 'languages', 'get').mockReturnValue(languages);
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('is English for everyone while the languages are not live', async () => {
    browser('ru-RU');
    const s = await store();
    expect(s.LANGUAGES_LIVE).toBe(false);
    expect(s.effectiveLanguage()).toEqual({ tag: 'en', chosen: false });
    expect(s.startLanguage()).toBeNull();
  });

  it('follows the browser until the person chooses, then keeps the choice', async () => {
    browser('ru-RU');
    const s = await store();
    window.localStorage.setItem(s.PREVIEW_KEY, '1');
    expect(s.effectiveLanguage()).toEqual({ tag: 'ru', chosen: false });
    window.localStorage.setItem(s.LANGUAGE_KEY, JSON.stringify({ tag: 'de', chosen: true }));
    expect(s.effectiveLanguage()).toEqual({ tag: 'de', chosen: true });
  });

  it('ignores a kept value it cannot use', async () => {
    browser('fr');
    const s = await store();
    window.localStorage.setItem(s.PREVIEW_KEY, '1');
    for (const bad of ['{', 'null', '"ru"', '{"tag":"xx","chosen":true}']) {
      window.localStorage.setItem(s.LANGUAGE_KEY, bad);
      expect(s.effectiveLanguage()).toEqual({ tag: 'fr', chosen: false });
    }
  });

  it('refuses a language we do not have and remembers nothing', async () => {
    const s = await store();
    expect(await s.chooseLanguage('xx')).toBe(false);
    expect(window.localStorage.getItem(s.LANGUAGE_KEY)).toBeNull();
  });
});
