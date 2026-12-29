/**
 * P1945: words that are kept in state, compared or searched for keep working in another language and across a change of
 * language. Each case failed while the words themselves were the value; the commit check refuses that now (`value`).
 */
import { act, render, screen } from '@testing-library/react';
import { t } from '@lingui/core/macro';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';
import { afterEach, describe, expect, it } from 'vitest';
import { shellMenuOmissions } from '@/app/components/layout/app-shell/shell-nav';
import { hintText } from '@/app/pages/meeting/guest-waiting-copy';
import { MEETINGS, meetingWords } from '@/app/tree/meeting-types/model';
import { ContactSupportText } from '@/auth/contact-support-text';
import { CONTACT_SUPPORT } from '@/auth/contact-support-copy';
import { follow, isSameLine, wordingsOf } from '@/i18n/copy';
import { i18n } from '@/i18n/i18n';
import { SaidError, shownError } from '@/i18n/shown-error';
import { isChunkErrorMessage } from '@/lib/chunk-error';

const german = (words: Record<string, string>) => act(() => i18n.loadAndActivate({ locale: 'de', messages: Object.fromEntries(Object.entries(words).map(([english, said]) => [generateMessageId(english), [said]])) }));
const english = () => act(() => i18n.loadAndActivate({ locale: 'en', messages: {} }));
afterEach(english);

describe('a sentence kept in state', () => {
  it('is known again after a change of language, and another one is not', () => {
    let SAVED = follow(() => t`Saved copy · updating…`, (words) => { SAVED = words; });
    const kept = SAVED;
    german({ 'Saved copy · updating…': 'Kopie' });
    expect(SAVED).toBe('Kopie');
    expect(isSameLine(kept, SAVED)).toBe(true);
    expect(isSameLine('Kopie', SAVED)).toBe(true);
    expect(isSameLine('Offline', SAVED)).toBe(false);
    expect(isSameLine(null, SAVED)).toBe(false);
    expect(wordingsOf(SAVED)).toEqual(['Kopie', 'Saved copy · updating…']);
    expect(wordingsOf('Nothing says this')).toEqual(['Nothing says this']);
  });

  it('"contact support" stays a link, in another language and in a text made before the change', () => {
    const before = `Error creating profile. Please ${CONTACT_SUPPORT}.`;
    german({ 'contact support': 'Support kontaktieren' });
    const { rerender } = render(<ContactSupportText text={`Bitte ${CONTACT_SUPPORT}.`} />);
    expect(screen.getByRole('link', { name: 'Support kontaktieren' })).toHaveAttribute('href', expect.stringMatching(/^mailto:/));
    rerender(<ContactSupportText text={before} />);
    expect(screen.getByRole('link', { name: 'contact support' })).toBeInTheDocument();
  });
});

it('what stands in the way of a microphone is a code, said in the language on screen', () => {
  const inEnglish = hintText('no-mic');
  german({ 'No microphone': 'Kein Mikrofon' });
  expect([inEnglish, hintText('no-mic'), hintText(null)]).toEqual(['No microphone', 'Kein Mikrofon', null]);
});

it('the menu finds its groups in any language', () => {
  const left = shellMenuOmissions([]);
  expect(left.length).toBeGreaterThan(3);
  german({ 'Use cases': 'Anwendungen', Learn: 'Lernen' });
  expect(shellMenuOmissions([])).toEqual(left);
});

it('two meetings whose names are the same in a language stay two choices', () => {
  german({ 'Post-mortem': 'Rückblick', Retrospective: 'Rückblick' });
  const keys = MEETINGS.flatMap((g) => g.keys);
  expect(new Set(keys).size).toBe(keys.length);
  expect(keys).toContain('another');
  expect(meetingWords('post_mortem')).toBe('Rückblick');
});

it('an error of the browser is recognised in its own English, whatever the app speaks', () => {
  german({ 'Loading chunk': 'Lade Teil', 'Failed to fetch dynamically imported module': 'Fehler' });
  expect(isChunkErrorMessage('Failed to fetch dynamically imported module: https://x/a.js')).toBe(true);
});

it('an error that is already in the reader\'s language is shown as it is; any other stays hidden', () => {
  german({});
  expect(shownError(new SaidError('Die Liste ist voll'), 'Fehler')).toBe('Die Liste ist voll');
  expect(shownError(new Error('Die Liste ist voll'), 'Fehler')).toBe('Fehler');
});
