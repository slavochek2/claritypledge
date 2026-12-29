/** P1945 A7: the language control and what a member's profile and device agree on. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageRow, LanguageSelect } from '@/i18n/language-select';
import { LANGUAGE_KEY, PREVIEW_KEY, chooseLanguage, showOriginal } from '@/i18n/language-store';
import { SAVED_KEY, languageToSave } from '@/i18n/language-to-save';
import { ProfileLanguage } from '@/i18n/profile-language';
import { i18n } from '@/i18n/i18n';
import { LANGUAGES } from '@/i18n/languages';

const h = vi.hoisted(() => ({ rpc: vi.fn(), auth: { user: null as null | { id: string }, session: null as unknown }, held: false }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc } }));
vi.mock('@/auth', () => ({ useAuth: () => h.auth }));
vi.mock('@/app/data/guest-account', () => ({ isHeldSession: () => h.held }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));

beforeEach(() => {
  localStorage.clear();
  h.rpc.mockReset().mockImplementation((_fn: string, p: { p_language: string }) => Promise.resolve({ data: p.p_language, error: null }));
  h.auth = { user: null, session: null };
  h.held = false;
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(['en-US']);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => { i18n.loadAndActivate({ locale: 'en', messages: {} }); await chooseLanguage('en'); });
});

describe('the control', () => {
  it('is not there while languages are not live', () => {
    const { container } = render(<><LanguageSelect place="footer" /><LanguageRow place="call" /></>);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists every language in its own script, named Language, and changes the app in place', async () => {
    localStorage.setItem(PREVIEW_KEY, '1');
    render(<LanguageSelect place="join" look="dark" />);
    const list = screen.getByRole('combobox', { name: 'Language' });
    for (const l of LANGUAGES) expect(screen.getByRole('option', { name: l.name })).toHaveAttribute('lang', l.tag);
    fireEvent.change(list, { target: { value: 'de' } });
    await waitFor(() => expect(i18n.locale).toBe('de'));
    expect(list).toBeInTheDocument(); // the same element: nothing was put up again
    expect(document.documentElement.lang).toBe('de');
    expect(JSON.parse(localStorage.getItem(LANGUAGE_KEY) ?? 'null')).toEqual({ tag: 'de', chosen: true });
  });

  it('while a signed page shows its English, the own language can be picked again', async () => {
    localStorage.setItem(PREVIEW_KEY, '1');
    await act(async () => { await chooseLanguage('de'); });
    render(<LanguageSelect place="footer" />);
    act(() => showOriginal());
    await waitFor(() => expect(i18n.locale).toBe('en'));
    const list = screen.getByRole('combobox');
    expect(list).toHaveValue('en'); // on 'de' the browser would not report picking it
    fireEvent.change(list, { target: { value: 'de' } });
    await waitFor(() => expect(i18n.locale).toBe('de'));
  });
});

it('the database test tries every language of the app', () => {
  const sql = readFileSync('scripts/test-p1945-profile-language.sql', 'utf8');
  const tried = /IN ARRAY ARRAY\[([^\]]+)\]/.exec(sql)?.[1]?.match(/[\w-]+/g);
  expect(tried).toEqual(LANGUAGES.map((l) => l.tag));
});

describe('what goes to the profile', () => {
  it.each([
    ['chosen here before signing in', { tag: 'th', chosen: true }, null, { tag: 'th', chosen: true }],
    ['only detected', { tag: 'th', chosen: false }, null, { tag: 'th', chosen: false }],
    ['already agreed', { tag: 'th', chosen: true }, 'me th', null],
    ['changed on this device since', { tag: 'de', chosen: true }, 'me th', { tag: 'de', chosen: true }],
    ['the phone now speaks another language', { tag: 'de', chosen: false }, 'me th', { tag: 'de', chosen: true }],
    ['left by another account on this device', { tag: 'th', chosen: true }, 'other th', { tag: 'th', chosen: false }],
    ['chosen after another account left', { tag: 'de', chosen: true }, 'other th', { tag: 'de', chosen: true }],
    ['the pseudo-language', { tag: 'en-XA', chosen: true }, null, null],
  ])('%s', (_name, now, saved, ask) => {
    expect(languageToSave('me', now, saved)).toEqual(ask);
  });

  const signIn = () => { localStorage.setItem(PREVIEW_KEY, '1'); h.auth = { user: { id: 'me' }, session: {} }; };

  it('the profile already has a language: this device takes it over and does not ask again', async () => {
    signIn();
    h.rpc.mockResolvedValue({ data: 'de', error: null });
    render(<ProfileLanguage />);
    await waitFor(() => expect(i18n.locale).toBe('de'));
    await waitFor(() => expect(localStorage.getItem(SAVED_KEY)).toBe('me de'));
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.rpc).toHaveBeenCalledWith('sync_my_language', { p_language: 'en', p_chosen: false });
  });

  it('a later choice is written', async () => {
    signIn();
    render(<ProfileLanguage />);
    await waitFor(() => expect(localStorage.getItem(SAVED_KEY)).toBe('me en'));
    await act(async () => { await chooseLanguage('de'); });
    await waitFor(() => expect(h.rpc).toHaveBeenLastCalledWith('sync_my_language', { p_language: 'de', p_chosen: true }));
  });

  it('two changes at once reach the profile in the order they were made', async () => {
    signIn();
    localStorage.setItem(SAVED_KEY, 'me en');
    const sent: string[] = [];
    const answers: (() => void)[] = [];
    h.rpc.mockImplementation((_fn: string, p: { p_language: string }) => { sent.push(p.p_language); return new Promise((done) => { answers.push(() => done({ data: p.p_language, error: null })); }); });
    const { unmount } = render(<ProfileLanguage />);
    await act(async () => { await chooseLanguage('de'); });
    await waitFor(() => expect(sent).toEqual(['de']));
    await act(async () => { await chooseLanguage('th'); });
    await act(async () => { await Promise.resolve(); });
    expect(sent).toEqual(['de']); // the second waits for the first
    answers[0]?.();
    await waitFor(() => expect(sent).toEqual(['de', 'th']));
    answers[1]?.();
    await waitFor(() => expect(localStorage.getItem(SAVED_KEY)).toBe('me th'));
    unmount();
  });

  it('a failed save is not remembered, so it is asked again', async () => {
    signIn();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    render(<ProfileLanguage />);
    await waitFor(() => expect(h.rpc).toHaveBeenCalled());
    expect(localStorage.getItem(SAVED_KEY)).toBeNull();
  });

  it('nothing is asked for a guest, signed out, or while languages are not live', async () => {
    signIn(); h.held = true;
    const one = render(<ProfileLanguage />); one.unmount();
    h.held = false; h.auth = { user: null, session: null };
    const two = render(<ProfileLanguage />); two.unmount();
    signIn(); localStorage.removeItem(PREVIEW_KEY);
    render(<ProfileLanguage />);
    await act(async () => { await Promise.resolve(); });
    expect(h.rpc).not.toHaveBeenCalled();
  });
});
