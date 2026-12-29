/**
 * @file p1955-dark-arrival.test.tsx
 * @description P1955 (founder, 2026-12-29: "white blinking then I see black"): the wait on the way into a meeting is dark, from the first paint
 * (index.html) to the app's own loader, and nowhere else.
 */
import { readFileSync } from 'node:fs';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { leadsToDarkPage } from '@/lib/meeting-arrival';
import { ArrivalLoader } from '@/components/ui/arrival-loader';
import { GuestInMeeting } from '@/auth/GuestInMeeting';

const CODE = 'Ab_-'.repeat(5) + 'Zz';
const MEETING = `/m/${CODE}`;
const CALL_PAGE = '/chats/c/11111111-1111-4111-8111-111111111111/call'; // P1946
const back = (to: string) => `source=signup&redirect=${encodeURIComponent(to)}`;
const emailed = (to: string) => `?token_hash=h1&type=email&redirect_to=${encodeURIComponent(`https://example.com/auth/callback?${back(to)}`)}`;

const CASES: [string, string, string, boolean][] = [
  ['the meeting itself', MEETING, '', true],
  ['back from Google', '/auth/callback', `?${back(MEETING)}&code=abc`, true],
  ['back from Google, the destination last', '/auth/callback', `?code=abc&redirect=${encodeURIComponent(MEETING)}`, true],
  ['an emailed link', '/auth/verify', emailed(MEETING), true],
  ['an emailed link, escaped in lower case as the mail server writes it', '/auth/verify', emailed(MEETING).replace(/%[0-9A-F]{2}/g, (x) => x.toLowerCase()), true],
  ['cancelled at Google: a light page follows', '/auth/callback', `?${back(MEETING)}&error=access_denied`, false],
  ['another destination', '/auth/callback', `?${back('/events/hike-1')}`, false],
  ['an emailed link to another page', '/auth/verify', emailed('/chats'), false],
  ['a longer path', '/auth/callback', `?${back(`${MEETING}/x`)}`, false],
  ['no destination', '/auth/callback', '', false],
  ['a broken escape', '/auth/callback', '?redirect=%', false],
  ['a short event link', '/m/deadbeef', '', false],
  ['the page with the Call button', CALL_PAGE, '', true],
  ['the page its email opens', '/auth/call-link', '?ticket=abc', true],
  ['the sign-in that email starts', '/auth/verify', `?token_hash=h1&type=magiclink&redirect=${encodeURIComponent(CALL_PAGE)}`, true],
  ['the chat below that page', CALL_PAGE.replace('/call', ''), '', false],
  ['a sign-in that ends in the chat', '/auth/callback', `?${back(CALL_PAGE.replace('/call', ''))}`, false],
  ['the event email\'s page', '/auth/event-link', '?ticket=abc', false],
  ['another page that carries the same words', '/login', `?redirect=${encodeURIComponent(MEETING)}`, false],
];

/** The check index.html runs before any of the app's code is there, taken from the real file. */
function firstPaintIsDark(pathname: string, search: string): boolean {
  const script = /<script data-meeting-arrival>([\s\S]*?)<\/script>/.exec(readFileSync('index.html', 'utf8'))?.[1];
  if (!script) throw new Error('index.html has lost its data-meeting-arrival script');
  const root = document.createElement('html');
  new Function('location', 'document', script)({ pathname, search }, { documentElement: root });
  return root.hasAttribute('data-to-meeting');
}

afterEach(() => window.history.replaceState(null, '', '/'));

describe('P1955: the way into a meeting is dark', () => {
  it.each(CASES)('%s', (_what, pathname, search, dark) => {
    expect(leadsToDarkPage({ pathname, search })).toBe(dark);
    expect(firstPaintIsDark(pathname, search)).toBe(dark);
    window.history.replaceState(null, '', pathname + search);
    render(<ArrivalLoader />);
    expect(screen.queryByTestId('arrival-dark') !== null).toBe(dark);
    expect(document.body.style.backgroundColor !== '').toBe(dark); // behind it too: the scrollbar's gutter showed white beside it
    expect(screen.getByRole('img', { name: 'Loading' })).toBeTruthy();
  });

  it.each([[MEETING, true], ['/chats', false]])('the question to a guest who opens a late link to %s: its button fits the ground', (to, dark) => {
    window.history.replaceState(null, '', `/auth/verify${emailed(to)}`);
    render(<GuestInMeeting onSignIn={() => {}} />);
    expect(screen.getByRole('button').className.includes('bg-blue-50')).toBe(!dark); // nearly white on the dark ground
  });

  it('stays dark when the sign-in takes the destination out of the address', () => {
    window.history.replaceState(null, '', `/auth/verify${emailed(MEETING)}`);
    const view = render(<ArrivalLoader />);
    window.history.replaceState(null, '', '/auth/verify');
    view.rerender(<ArrivalLoader />);
    expect(screen.getByTestId('arrival-dark')).toBeTruthy();
  });
});
