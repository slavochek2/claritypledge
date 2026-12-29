/** P1945 D10: the line under a signing button, and that every place that signs a text has it. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { i18n } from '@/i18n/i18n';
import { LANGUAGE_KEY, PREVIEW_KEY, chooseLanguage } from '@/i18n/language-store';
import { TranslatedNote } from '@/i18n/translated-note';

beforeEach(() => { localStorage.clear(); vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['en-US']); });
afterEach(async () => { vi.restoreAllMocks(); localStorage.setItem(PREVIEW_KEY, '1'); await act(async () => { await chooseLanguage('en'); }); });

const inGerman = async () => { localStorage.setItem(PREVIEW_KEY, '1'); await act(async () => { await chooseLanguage('de'); }); };

it('is not there in English, nor while languages are not live', () => {
  const { container } = render(<TranslatedNote />);
  expect(container).toBeEmptyDOMElement();
});

it('turns the page to the original and back, without touching what was typed or the stored choice', async () => {
  await inGerman();
  render(<><input aria-label="reason" defaultValue="" /><TranslatedNote /></>);
  fireEvent.change(screen.getByLabelText('reason'), { target: { value: 'typed' } });
  const stored = localStorage.getItem(LANGUAGE_KEY);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(i18n.locale).toBe('en'));
  expect(localStorage.getItem(LANGUAGE_KEY)).toBe(stored);
  expect(screen.getByLabelText('reason')).toHaveValue('typed');
  fireEvent.click(screen.getByRole('button', { name: 'Show in Deutsch' }));
  await waitFor(() => expect(i18n.locale).toBe('de'));
});

it('when the page is in English because the language could not load, the button asks for it again', async () => {
  await inGerman();
  act(() => i18n.loadAndActivate({ locale: 'en', messages: {} }));
  render(<TranslatedNote />);
  fireEvent.click(screen.getByRole('button', { name: 'Show in Deutsch' }));
  await waitFor(() => expect(i18n.locale).toBe('de'));
});

it('leaving the page while it shows the original gives the language back', async () => {
  await inGerman();
  const page = render(<TranslatedNote />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() => expect(i18n.locale).toBe('en'));
  page.unmount();
  await waitFor(() => expect(i18n.locale).toBe('de'));
});

const PLACES: [string, string, number][] = [
  ['the Pledge', 'src/app/components/pledge/sign-pledge-form.tsx', 1],
  ['the Partner Agreement, sent', 'src/app/pages/create-agreement-page.tsx', 1],
  ['the Partner Agreement, co-signed (signed out and signed in)', 'src/app/pages/accept-agreement-page.tsx', 2],
  ['the Group Terms', 'src/app/pages/org-join-terms.tsx', 1],
  ['the meeting terms in a call', 'src/app/components/calls/EventRoomPrincipleOverlay.tsx', 1],
  ['the meeting terms on the event screen', 'src/app/prototypes/events/components/EventRoomMeet.tsx', 1],
  ['the Group Terms after an event (first join and joining again)', 'src/app/prototypes/events/close/EventClosePage.tsx', 2],
  ['the meeting terms on their page', 'src/app/components/agreements/meeting-principle-view.tsx', 1],
];
it.each(PLACES)('%s has the line', (_name, file, times) => {
  expect(readFileSync(file, 'utf8').match(/<TranslatedNote\b/g)).toHaveLength(times);
});

it('and no other screen has it', () => {
  const files = (readdirSync('src', { recursive: true }) as string[]).filter((f) => f.endsWith('.tsx') && !f.startsWith('tests/')).map((f) => `src/${f}`);
  expect(files.filter((f) => /<TranslatedNote\b/.test(readFileSync(f, 'utf8'))).sort()).toEqual(PLACES.map(([, f]) => f).sort());
});
