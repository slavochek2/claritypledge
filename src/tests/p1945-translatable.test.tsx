// P1945 B: "Translate" under words a person wrote: when it is offered, what it shows, and what this device keeps.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FunctionsHttpError } from '@supabase/supabase-js';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke } } }));

import { Translatable } from '@/app/components/shared/Translatable';
import { alreadyReadable } from '@/app/components/shared/already-readable';
import { forgetTranslations } from '@/app/data/kept-translations';
import { clearSessionScopedState } from '@/auth/session-end';
import { authStorageKey } from '@/auth/stored-session';

const ID = '11111111-1111-4111-8111-111111111111';
const show = (text = 'Hallo Welt', of: { kind: 'story' | 'message'; id: string } | null = { kind: 'story', id: ID }) => (
  <Translatable of={of} text={text}>{(words) => <p data-testid="words">{words}</p>}</Translatable>
);
const words = () => screen.getByTestId('words').textContent;
const button = (name: string) => screen.getByRole('button', { name });
const refused = (status: number, body: object) => ({ data: null, error: new FunctionsHttpError(new Response(JSON.stringify(body), { status })) });

const signedInAs = (id: string | null) => {
  const key = authStorageKey('https://test.supabase.co')!;
  if (id) localStorage.setItem(key, JSON.stringify({ user: { id } }));
  else localStorage.removeItem(key);
};
const onDevice = () => localStorage.getItem('cp_translations');

beforeEach(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://test.supabase.co');
  localStorage.clear();
  forgetTranslations();
  localStorage.setItem('cp_languages_preview', '1');
  invoke.mockReset().mockResolvedValue({ data: { text: 'Hello world', language: 'de' }, error: null });
});

describe('Translate', () => {
  it('is not there while the app has one language, nor for words without a name', () => {
    localStorage.removeItem('cp_languages_preview');
    const { unmount } = render(show());
    expect(screen.queryByRole('button')).toBeNull();
    unmount();
    localStorage.setItem('cp_languages_preview', '1');
    render(show('Hallo Welt', null));
    expect(words()).toBe('Hallo Welt');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the translation, says it is one, and goes back; the second look asks nobody', async () => {
    const { unmount } = render(show());
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(words()).toBe('Hello world'));
    expect(invoke).toHaveBeenCalledWith('translate-content', expect.objectContaining({ body: { kind: 'story', id: ID, target: 'en' } }));
    expect(screen.getByText('Automatically translated.')).toBeTruthy();
    fireEvent.click(button('See original'));
    expect(words()).toBe('Hallo Welt');
    unmount();
    render(show());
    fireEvent.click(button('Translate'));
    expect(words()).toBe('Hello world');
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('keeps what is inside alive: a card is not built anew when its words change', async () => {
    const built = vi.fn();
    const Card = ({ words: w }: { words: string }) => { useEffect(() => { built(); }, []); return <p data-testid="words">{w}</p>; };
    render(<Translatable of={{ kind: 'story', id: ID }} text="Hallo Welt">{(w) => <Card words={w} />}</Translatable>);
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(words()).toBe('Hello world'));
    expect(screen.getByTestId('words').closest('[lang]')?.getAttribute('lang')).toBe('en');
    fireEvent.click(button('See original'));
    expect(screen.getByTestId('words').closest('[lang]')).toBeNull();
    expect(built).toHaveBeenCalledTimes(1);
  });

  it('never sends the words', async () => {
    render(show());
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(words()).toBe('Hello world'));
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('Hallo');
  });

  it('goes back to the original when the words change, and drops what was kept for the old ones', async () => {
    const { rerender } = render(show());
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(words()).toBe('Hello world'));
    rerender(show('Hallo Mond'));
    expect(words()).toBe('Hallo Mond');
    expect(localStorage.getItem('cp_translations')).toBeNull();
    rerender(show()); // the first words are back: a translation opens only on a tap
    expect(words()).toBe('Hallo Welt');
  });

  it('an answer for words that changed meanwhile is not shown', async () => {
    let answer: (v: unknown) => void = () => {};
    invoke.mockReturnValue(new Promise((r) => { answer = r; }));
    const { rerender } = render(show());
    fireEvent.click(button('Translate'));
    expect(button('Translating…').getAttribute('aria-busy')).toBe('true');
    fireEvent.click(button('Translating…'));
    expect(invoke).toHaveBeenCalledTimes(1);
    rerender(show('Hallo Mond'));
    await act(async () => { answer({ data: { text: 'Hello world', language: 'de' }, error: null }); });
    expect(words()).toBe('Hallo Mond');
  });

  it('disappears for good once the words turn out to be in the reader\'s language', async () => {
    invoke.mockResolvedValue({ data: { text: null, language: 'en' }, error: null });
    const { unmount } = render(show('Hello'));
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
    unmount();
    render(show('Hello'));
    expect(screen.queryByRole('button')).toBeNull();
  });

  it.each([
    [429, { error: 'limit', until: 'day' }, "You've reached today's translations, try again tomorrow"],
    [429, { error: 'limit', until: 'month' }, 'Translations are paused until next month'],
    [422, { error: 'too_long' }, 'This text is too long to translate'],
    [404, { error: 'not_found' }, "Couldn't translate this. Please try again."],
  ])('says why there is none: %s %j', async (status, body, line) => {
    invoke.mockResolvedValue(refused(status, body));
    render(show());
    fireEvent.click(button('Translate'));
    expect((await screen.findByRole('alert')).textContent).toBe(line);
    expect(words()).toBe('Hallo Welt');
    expect(button('Translate')).toBeTruthy();
  });

  it('a tap does not open the card around it', async () => {
    const opened = vi.fn();
    render(<div role="button" tabIndex={0} onClick={opened} onKeyDown={opened}>{show()}</div>);
    const inner = screen.getByText('Translate');
    fireEvent.keyDown(inner, { key: 'Enter' });
    fireEvent.click(inner);
    await waitFor(() => expect(words()).toBe('Hello world'));
    expect(opened).not.toHaveBeenCalled();
  });
});

describe('what this device keeps', () => {
  it('goes on sign-out', async () => {
    render(show());
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(localStorage.getItem('cp_translations')).toContain('Hello world'));
    clearSessionScopedState(false);
    expect(localStorage.getItem('cp_translations')).toBeNull();
  });
  it('is not kept when the answer comes after they signed out', async () => {
    signedInAs('a');
    let answer = (_: unknown) => {};
    invoke.mockReturnValue(new Promise((done) => { answer = done; }));
    render(show());
    fireEvent.click(button('Translate'));
    signedInAs(null);
    clearSessionScopedState(false);
    await act(async () => answer({ data: { text: 'Hello world', language: 'de' }, error: null }));
    expect(onDevice()).toBeNull();
  });
  it('goes when somebody else is signed in, without a sign-out between', async () => {
    signedInAs('a');
    const { unmount } = render(show());
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(onDevice()).toContain('Hello world'));
    unmount();
    signedInAs('b');
    render(show());
    expect(onDevice()).toBeNull();
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(words()).toBe('Hello world'));
    expect(invoke).toHaveBeenCalledTimes(2);
  });
  it('leaves the device after 30 days, not only the screen', () => {
    const at = (days: number) => ({ text: `${days} days`, language: 'de', of: 1, at: Date.now() - days * 24 * 60 * 60 * 1000 });
    localStorage.setItem('cp_translations', JSON.stringify({ owner: '', all: [['x', at(29)], ['y', at(31)]] }));
    render(show());
    expect(onDevice()).toContain('29 days');
    expect(onDevice()).not.toContain('31 days');
  });
  it('is not used after 30 days', async () => {
    const { unmount } = render(show());
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(words()).toBe('Hello world'));
    unmount();
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 24 * 60 * 60 * 1000);
    render(show());
    expect(onDevice()).toBeNull(); // the tab was open all along, so nothing was loaded again
    fireEvent.click(button('Translate'));
    await waitFor(() => expect(words()).toBe('Hello world'));
    expect(invoke).toHaveBeenCalledTimes(2);
    now.mockRestore();
  });
});

describe('letters that belong to one language', () => {
  it.each([
    ['สวัสดี', 'th', true], ['สวัสดี hello', 'th', false], ['สวัสดี', 'en', false], ['안녕하세요!', 'ko', true], ['こんにちは世界', 'ja', true],
    ['世界', 'ja', false], ['世界', 'zh-Hans', false], ['Привет', 'ru', false], ['မင်္ဂလာပါ', 'my', false], ['👍 123', 'en', true],
    ['https://example.com/abc #tag', 'de', true],
  ] as const)('%s for %s: %s', (text, language, readable) => { expect(alreadyReadable(text, language)).toBe(readable); });
});
