/**
 * @file p1955-one-screen.test.tsx
 * @description P1955 (founder, 2026-12-29): the meeting link's door is one screen that stays put. The title and the tile never change, email is
 * asked on the page, Back (ours and the browser's) leads to the three choices, everyone sees who they join as, and after signing in one press asks.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, cleanup } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn(), peekDoor: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
const { signInWithEmail, signInWithGoogle, enterAsGuest, start } = vi.hoisted(() => ({ signInWithEmail: vi.fn(), signInWithGoogle: vi.fn(), enterAsGuest: vi.fn(), start: vi.fn(async () => undefined) }));
vi.mock('@/app/data/api', async (orig) => ({ ...(await orig<object>()), signInWithEmail, signInWithGoogle }));
vi.mock('@/app/data/guest-account', async (orig) => ({ ...(await orig<object>()), enterAsGuest }));
const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mixpanel', () => ({ analytics: { stopSessionRecording: vi.fn(), track } }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => ({ start, screenOpen: false }) }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <div data-testid="focus-header" /> }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { allowMicrophone } from '@/tests/helpers/p1857-mic-allowed';

const CODE = 'A'.repeat(22);
const host = { name: 'Ada', avatarUrl: null, avatarColor: null, hasPledged: false };
const peek = (state: string) => ({ state, conversationId: null, host });
const TITLE = 'Ada invited you to a meeting';
const WAIT = 'Please wait until a meeting host brings you into the call';
const OPEN = { state: 'open', hostName: 'Ada' };

let router: ReturnType<typeof createMemoryRouter>;
function open(state?: object) {
  router = createMemoryRouter(
    [{ path: '/m/:code', element: <MeetingLinkPage /> }, { path: '*', element: <div data-testid="elsewhere" /> }],
    { initialEntries: ['/feed', { pathname: `/m/${CODE}`, state }], initialIndex: 1 },
  );
  return render(<RouterProvider router={router} />);
}
const button = (name: string) => screen.queryByRole('button', { name });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** Right after a step changed a press does nothing: it is the second half of a double click or tap. */
const settled = () => act(async () => { await new Promise((r) => setTimeout(r, 360)); });
/** What the real one does: the browser holds a guest's login, with its profile once that was read. */
const becomeGuest = (user: object | null = null) => { auth.value = { ...auth.value, session: { user: { id: 'g1', is_anonymous: true } }, user }; };
const choicesShow = () => waitFor(() => expect(button('Join as guest')).not.toBeNull());

let restoreMic = () => {};
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  restoreMic = allowMicrophone();
  auth.value = { user: null, session: null, isLoading: false, sessionChecked: true, refreshProfile: vi.fn() };
  svc.peekDoor.mockReset().mockResolvedValue(OPEN);
  svc.peekMeeting.mockReset().mockResolvedValue(peek('can_ask'));
  svc.askToJoin.mockReset().mockResolvedValue(peek('waiting'));
  signInWithEmail.mockReset().mockResolvedValue({ error: null });
  signInWithGoogle.mockReset().mockResolvedValue({ error: null });
  enterAsGuest.mockReset().mockResolvedValue(undefined);
});
afterEach(() => restoreMic());

const toEmail = async () => {
  open();
  await screen.findByText(TITLE);
  press('Continue with email');
  await screen.findByLabelText('Enter your email');
};
const sendTo = async (email: string) => {
  type('Enter your name', '  Nina  ');
  type('Enter your email', email);
  await act(async () => press('Email me a link'));
};

describe('the title and the tile stay', () => {
  it.each(['Join as guest', 'Continue with email'])('%s changes only what is under them', async (choice) => {
    open();
    const title = await screen.findByText(TITLE);
    const tile = screen.getByTestId('guest-tile');
    press(choice);
    await screen.findByLabelText('Enter your name');
    expect(screen.getByText(TITLE)).toBe(title); // the same elements, not new ones that look alike
    expect(screen.getByTestId('guest-tile')).toBe(tile);
    expect(button('Continue with Google')).toBeNull();
    await settled();
    press('Other ways to join');
    await choicesShow();
    expect(screen.getByText(TITLE)).toBe(title);
    expect(screen.getByTestId('guest-tile')).toBe(tile);
  });
});

describe('Back', () => {
  it.each(['Join as guest', 'Continue with email'])('the browser\'s own Back leads from "%s" to the three choices, and the next one out', async (choice) => {
    open();
    await screen.findByText(TITLE);
    press(choice);
    await screen.findByLabelText('Enter your name');
    await act(async () => router.navigate(-1));
    await choicesShow();
    expect(screen.queryByTestId('elsewhere')).toBeNull();
    await act(async () => router.navigate(-1));
    expect(await screen.findByTestId('elsewhere')).toBeTruthy();
  });

  it('two quick presses of "Other ways to join" go one step, not out of the page', async () => {
    open();
    await screen.findByText(TITLE);
    press('Join as guest');
    const back = await screen.findByRole('button', { name: 'Other ways to join' });
    await settled();
    fireEvent.click(back);
    fireEvent.click(back);
    await choicesShow();
    expect(screen.queryByTestId('elsewhere')).toBeNull();
  });

  it('a double tap goes one step, there and back: the other button now stands under the finger', async () => {
    open();
    await screen.findByText(TITLE);
    press('Join as guest');
    fireEvent.click(await screen.findByRole('button', { name: 'Other ways to join' }));
    await settled();
    expect(screen.getByLabelText('Enter your name')).toBeTruthy();
    press('Other ways to join');
    fireEvent.click(await screen.findByRole('button', { name: 'Join as guest' }));
    await settled();
    expect(button('Join as guest')).not.toBeNull();
  });

  it('while "Ask to join" runs it withdraws the ask: the host sees nobody', async () => {
    open();
    await screen.findByText(TITLE);
    press('Join as guest');
    await screen.findByLabelText('Enter your name');
    type('Enter your name', 'Lena');
    let entered = () => {};
    enterAsGuest.mockReturnValueOnce(new Promise<void>((r) => { entered = () => { becomeGuest(); r(); }; }));
    await act(async () => press('Ask to join'));
    expect(enterAsGuest).toHaveBeenCalledTimes(1);
    await act(async () => router.navigate(-1));
    await act(async () => entered());
    expect(svc.askToJoin).not.toHaveBeenCalled();
    // The account was made, so they are a guest now (P1809: another sign-in would make a second account). Asking still works.
    expect(button('Continue with Google')).toBeNull();
    expect((screen.getByLabelText('Enter your name') as HTMLInputElement).value).toBe('Lena');
    await act(async () => press('Ask to join'));
    expect(svc.askToJoin).toHaveBeenCalledTimes(1);
  });

  const askAsLena = async () => {
    open();
    await screen.findByText(TITLE);
    press('Join as guest');
    await screen.findByLabelText('Enter your name');
    type('Enter your name', 'Lena');
    await act(async () => press('Ask to join'));
  };

  it('while the link is still being read for "Ask to join": no account is made, and the choices are back', async () => {
    let answer = (_: object) => {};
    svc.peekDoor.mockResolvedValueOnce(OPEN).mockReturnValue(new Promise((r) => { answer = r; }));
    await askAsLena();
    await act(async () => router.navigate(-1));
    await act(async () => answer(OPEN));
    expect(enterAsGuest).not.toHaveBeenCalled();
    await choicesShow();
  });

  it('the profile arrives before the withdrawn press ends: the page goes on, not the loading picture', async () => {
    let entered = () => {};
    enterAsGuest.mockReturnValueOnce(new Promise<void>((r) => { entered = r; }));
    await askAsLena();
    becomeGuest({ id: 'g1', name: 'Lena' });
    await act(async () => router.navigate(-1));
    await act(async () => entered());
    expect((await screen.findByTestId('joining-as')).textContent).toBe('Joining as Lena (guest)');
    expect(svc.askToJoin).not.toHaveBeenCalled();
  });

  it('after the ask went out: it is taken back from the host', async () => {
    enterAsGuest.mockImplementationOnce(async () => becomeGuest({ id: 'g1', name: 'Lena' }));
    let answer = (_: object) => {};
    svc.askToJoin.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    svc.cancelAsk.mockResolvedValue(undefined);
    await askAsLena();
    expect(svc.askToJoin).toHaveBeenCalledTimes(1);
    await act(async () => router.navigate(-1));
    await act(async () => answer(peek('waiting')));
    expect(svc.cancelAsk.mock.calls).toEqual([[CODE]]);
    expect(await screen.findByRole('button', { name: 'Ask to join' })).toBeTruthy();
    expect(screen.queryByText(WAIT)).toBeNull();
  });

  it('a withdrawn press that then fails says nothing the next time', async () => {
    let fail = () => {};
    enterAsGuest.mockReturnValueOnce(new Promise<void>((_, no) => { fail = () => no(new Error('net')); }));
    await askAsLena();
    await act(async () => router.navigate(-1));
    await act(async () => fail());
    await choicesShow();
    await settled();
    press('Join as guest');
    await screen.findByLabelText('Enter your name');
    expect(screen.queryByTestId('door-error')).toBeNull();
  });

  it('Google pressed, then guest while the link was still being read: nobody is taken to Google', async () => {
    open();
    await screen.findByText(TITLE);
    let answer = (_: object) => {};
    svc.peekDoor.mockReturnValue(new Promise((r) => { answer = r; }));
    press('Continue with Google');
    press('Join as guest');
    await screen.findByLabelText('Enter your name');
    await act(async () => answer(OPEN));
    expect(signInWithGoogle).not.toHaveBeenCalled();
  });

  it('a name typed for one way is there for the other', async () => {
    open();
    await screen.findByText(TITLE);
    press('Join as guest');
    type('Enter your name', 'Nina');
    await settled();
    press('Other ways to join');
    await choicesShow();
    await settled();
    press('Continue with email');
    expect((await screen.findByLabelText('Enter your name') as HTMLInputElement).value).toBe('Nina');
  });
});

describe('email, on the page', () => {
  it('sends the sign-up link with this meeting as the way back, and says where to look, without leaving', async () => {
    await toEmail();
    const terms = screen.getByTestId('signup-terms-line');
    expect(terms.compareDocumentPosition(screen.getByRole('button', { name: 'Email me a link' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // P1781
    await sendTo(' nina@example.com ');
    expect(signInWithEmail.mock.calls).toEqual([['nina@example.com', 'signup', { redirect: `/m/${CODE}`, name: 'Nina' }]]);
    expect(screen.getByTestId('door-email-sent').textContent).toContain('We sent a link to nina@example.com.');
    expect(screen.getByText(TITLE)).toBeTruthy();
    expect(track).toHaveBeenCalledWith('signup_magic_link_sent', { source: 'meeting-link' });
    expect(JSON.parse(localStorage.getItem('cp-signup-terms-tick') ?? '{}').email).toBe('nina@example.com'); // P1768: the press was the acceptance
  });

  it.each([['', 'nina@example.com', 'Please enter your name'], ['Nina', '', 'Please enter your email address'], ['Nina', 'nina@', 'Please enter a valid email address']])('name "%s", email "%s": says what is missing and sends nothing', async (name, email, words) => {
    await toEmail();
    type('Enter your name', name);
    type('Enter your email', email);
    await act(async () => press('Email me a link'));
    expect(screen.getByTestId('door-error').textContent).toBe(words);
    expect(signInWithEmail).not.toHaveBeenCalled();
    type('Enter your name', 'Nina N');
    expect(screen.queryByTestId('door-error')).toBeNull();
  });

  it('a refusal says so and keeps the form; a limit says how long to wait', async () => {
    await toEmail();
    signInWithEmail.mockResolvedValueOnce({ error: { status: 500, message: 'Database error' } });
    await sendTo('nina@example.com');
    expect(screen.getByTestId('door-error').textContent).toBe("We couldn't send the email. Please try again.");
    signInWithEmail.mockResolvedValueOnce({ error: { status: 429, message: 'you can only request this after 52 seconds' } });
    await act(async () => press('Email me a link'));
    expect(screen.getByTestId('door-error').textContent).toBe('you can only request this after 52 seconds');
    signInWithEmail.mockRejectedValueOnce(new Error('offline'));
    await act(async () => press('Email me a link'));
    expect(screen.getByTestId('door-error').textContent).toBe("We couldn't send the email. Please try again.");
    expect(localStorage.getItem('cp-signup-terms-tick')).toBeNull();
    await act(async () => press('Email me a link'));
    expect(screen.getByTestId('door-email-sent')).toBeTruthy();
  });

  it('can be sent again, or to another address', async () => {
    await toEmail();
    await sendTo('nina@example.com');
    await act(async () => press('Send it again'));
    expect(signInWithEmail).toHaveBeenCalledTimes(2);
    expect(screen.getByText('We sent it again.')).toBeTruthy();
    press('Use a different email');
    expect(document.activeElement).toBe(screen.getByLabelText('Enter your email'));
    expect((screen.getByLabelText('Enter your email') as HTMLInputElement).value).toBe('nina@example.com');
    await sendTo('n2@example.com');
    expect(screen.getByTestId('door-email-sent').textContent).toContain('n2@example.com');
    expect(screen.queryByText('We sent it again.')).toBeNull();
  });

  it('starts at the name when there is none yet', async () => {
    await toEmail();
    expect(document.activeElement).toBe(screen.getByLabelText('Enter your name'));
  });

  it('a second press while the first is out sends one email', async () => {
    await toEmail();
    let answer = (_: object) => {};
    signInWithEmail.mockReturnValue(new Promise((r) => { answer = r; }));
    type('Enter your name', 'Nina');
    type('Enter your email', 'nina@example.com');
    const form = screen.getByTestId('door-email');
    await act(async () => { fireEvent.submit(form); fireEvent.submit(form); });
    await act(async () => answer({ error: null }));
    expect(signInWithEmail).toHaveBeenCalledTimes(1);
  });

  it('gone back while the link was still being read: no email goes out, and the form is ready again', async () => {
    await toEmail();
    let answer = (_: object) => {};
    svc.peekDoor.mockReturnValue(new Promise((r) => { answer = r; }));
    await sendTo('nina@example.com');
    await settled();
    press('Other ways to join');
    await choicesShow();
    await act(async () => answer(OPEN));
    expect(signInWithEmail).not.toHaveBeenCalled();
    await settled();
    press('Continue with email');
    expect((await screen.findByRole('button', { name: 'Email me a link' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('gone back while the email was being sent: they stay on the choices', async () => {
    await toEmail();
    let answer = (_: object) => {};
    signInWithEmail.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    await sendTo('nina@example.com');
    await settled();
    press('Other ways to join');
    await choicesShow();
    await act(async () => answer({ error: null }));
    await settled();
    expect(button('Join as guest')).not.toBeNull();
    expect(screen.queryByTestId('door-email-sent')).toBeNull();
  });

  it('"Other ways to join" on "Check your email" leads to the choices, not to the form', async () => {
    await toEmail();
    await sendTo('nina@example.com');
    await settled();
    press('Other ways to join');
    await choicesShow();
    expect(screen.queryByTestId('elsewhere')).toBeNull();
  });

  it('loaded again on the choices, then Forward: "Send it again" and "Use a different email" know the address', async () => {
    router = createMemoryRouter(
      [{ path: '/m/:code', element: <MeetingLinkPage /> }],
      { initialEntries: [`/m/${CODE}`, { pathname: `/m/${CODE}`, state: { doorStep: 'email', sent: { to: 'nina@example.com', name: 'Nina' } } }], initialIndex: 0 },
    );
    render(<RouterProvider router={router} />);
    await choicesShow();
    await act(async () => router.navigate(1));
    await screen.findByTestId('door-email-sent');
    await act(async () => press('Send it again'));
    expect(signInWithEmail).toHaveBeenLastCalledWith('nina@example.com', 'signup', { redirect: `/m/${CODE}`, name: 'Nina' });
    await act(async () => press('Use a different email'));
    expect((screen.getByLabelText('Enter your email') as HTMLInputElement).value).toBe('nina@example.com');
  });

  it('loaded again after a visit to the mail app: it still says where to look, and can send again', async () => {
    await toEmail();
    await sendTo('nina@example.com');
    const kept = router.state.location.state;
    cleanup();
    open(kept);
    expect((await screen.findByTestId('door-email-sent')).textContent).toContain('nina@example.com');
    await act(async () => press('Send it again'));
    expect(signInWithEmail).toHaveBeenLastCalledWith('nina@example.com', 'signup', { redirect: `/m/${CODE}`, name: 'Nina' });
  });

  it.each([[true, 'left at "Check your email" while another tab joined: goes to the chat and leaves the call to that tab'], [false, 'a member who opens the link: joins']])('door shown first: %s: %s', async (atDoor) => {
    svc.peekMeeting.mockResolvedValue({ state: 'member', conversationId: 'conv-1', host });
    const signIn = () => { auth.value = { user: { name: 'Nina' }, session: { user: { is_anonymous: false } }, isLoading: false, sessionChecked: true, refreshProfile: vi.fn() }; };
    if (!atDoor) signIn();
    open();
    if (atDoor) {
      await screen.findByText(TITLE);
      signIn();
      await act(async () => router.navigate(`/m/${CODE}?again`, { replace: true })); // any render: the page reads the shared login
    }
    await screen.findByTestId('elsewhere');
    expect(start).toHaveBeenCalledTimes(atDoor ? 0 : 1);
  });
});

describe('signed in from another tab while this one stood at the door', () => {
  const signedInElsewhere = async () => {
    auth.value = { user: { name: 'Nina' }, session: { user: { is_anonymous: false } }, isLoading: false, sessionChecked: true, refreshProfile: vi.fn() };
    await act(async () => router.navigate(`/m/${CODE}?again`, { replace: true })); // any render: the page reads the shared login
  };

  it.each([[false, 0, 'that tab asked: the call is left to it'], [true, 1, 'asked here: the call starts here']])('let in after waiting, "Ask to join" pressed here: %s: %i calls started (%s)', async (askedHere, calls) => {
    svc.peekMeeting.mockResolvedValue(peek(askedHere ? 'can_ask' : 'waiting'));
    open();
    await screen.findByText(TITLE);
    await signedInElsewhere();
    if (askedHere) {
      await screen.findByTestId('joining-as');
      await act(async () => press('Ask to join'));
    }
    await screen.findByText(WAIT);
    svc.peekMeeting.mockResolvedValue({ state: 'member', conversationId: 'conv-1', host });
    await screen.findByTestId('elsewhere', {}, { timeout: 6000 }); // the page looks every 4 seconds
    expect(start).toHaveBeenCalledTimes(calls);
  }, 12_000);

  it('with a guest\'s microphone question open: its answer asks as the person now signed in', async () => {
    restoreMic();
    open();
    await screen.findByText(TITLE);
    press('Join as guest');
    await screen.findByLabelText('Enter your name');
    type('Enter your name', 'Lena');
    await act(async () => press('Ask to join'));
    await screen.findByTestId('mic-question');
    await signedInElsewhere();
    await screen.findByTestId('joining-as');
    await screen.findByTestId('mic-question');
    await act(async () => press('Continue without'));
    expect(await screen.findByText(WAIT)).toBeTruthy();
    expect(svc.askToJoin).toHaveBeenCalledTimes(1);
    expect(enterAsGuest).not.toHaveBeenCalled();
  });
});

describe('who you join as', () => {
  const signedIn = (user: object, anonymous = false) => {
    auth.value = { ...auth.value, session: { user: { id: 'u1', is_anonymous: anonymous } }, user: { id: 'u1', hasPledged: false, ...user } };
  };

  it('signed in: the name and the photo, while asking and while waiting', async () => {
    signedIn({ name: 'Mia Member', avatarUrl: 'https://example.com/mia.jpg' });
    open();
    expect((await screen.findByTestId('joining-as')).textContent).toBe('Joining as Mia Member');
    expect(screen.getByTestId('guest-tile').querySelector('img')?.getAttribute('src')).toBe('https://example.com/mia.jpg');
    press('Ask to join');
    await screen.findByText(WAIT);
    expect(screen.getByTestId('joining-as').textContent).toBe('Joining as Mia Member');
  });

  it('a guest is called one', async () => {
    signedIn({ name: 'Lena' }, true);
    open();
    expect((await screen.findByTestId('joining-as')).textContent).toBe('Joining as Lena (guest)');
  });

  it('the answer to the microphone question asks to join', async () => {
    restoreMic();
    signedIn({ name: 'Mia' });
    open();
    await screen.findByTestId('mic-question');
    expect(svc.askToJoin).not.toHaveBeenCalled();
    await act(async () => press('Continue without'));
    expect(await screen.findByText(WAIT)).toBeTruthy();
    expect(svc.askToJoin.mock.calls).toEqual([[CODE]]);
  });

  it('the question answered while already waiting asks nobody again', async () => {
    restoreMic();
    signedIn({ name: 'Mia' });
    svc.peekMeeting.mockResolvedValue(peek('waiting'));
    open();
    await screen.findByTestId('mic-question');
    await act(async () => press('Continue without'));
    expect(screen.getByText(WAIT)).toBeTruthy();
    expect(svc.askToJoin).not.toHaveBeenCalled();
  });

  it('an answer whose ask failed says so and leaves "Ask to join"', async () => {
    restoreMic();
    signedIn({ name: 'Mia' });
    svc.askToJoin.mockRejectedValueOnce(new Error('net'));
    open();
    await screen.findByTestId('mic-question');
    await act(async () => press('Continue without'));
    expect(await screen.findByTestId('meeting-link-error')).toBeTruthy();
    press('Ask to join');
    expect(await screen.findByText(WAIT)).toBeTruthy();
  });
});
