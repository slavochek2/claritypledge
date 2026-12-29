// @vitest-environment jsdom
/**
 * P1935: a private letter opened through its link while nobody is signed in is checked again when someone signs in, and
 * leaves the screen when it is not addressed to them. Its own reader's sign-in must not reload the page (P694).
 * One person replacing another is ChatProvider's remount (p1560-chat-provider-keeps-page-on-pending) and is driven in
 * e2e/p1935-letter-follows-the-account.spec.ts.
 */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

const DELIVERY_ID = 'delivery-p1935';
const LETTER_ID = 'letter-p1935';

vi.mock('@/auth', () => ({ useAuth: vi.fn() }));

// ── Letters service mock ─────────────────────────────────────────────────────

vi.mock('@/app/data/letters-service', () => ({
  getLetterForReading: vi.fn().mockResolvedValue(null),       // RLS returns null for wrong user
  getLetterForReadingByToken: vi.fn(),                        // P1071: returns is_intended_recipient, not receiver_email
  getLetterForPublicReading: vi.fn().mockResolvedValue(null),
  claimLetterDelivery: vi.fn().mockResolvedValue(true),
  updateDeliveryStatus: vi.fn().mockResolvedValue(undefined),
  updateDeliveryStatusByToken: vi.fn().mockResolvedValue(undefined),
  submitLetterResponseAuthenticated: vi.fn(),
  getLetterPointResponses: vi.fn().mockResolvedValue({}),
  getLetterPointResponsesByToken: vi.fn().mockResolvedValue({}),
  getLetterPositionStories: vi.fn().mockResolvedValue(new Map()),
  getExplainBacksForDelivery: vi.fn().mockResolvedValue([]),
}));

// ── Supabase mock (for stale-terms check) ────────────────────────────────────

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: { accepted_terms_version: 'v1' }, error: null }),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    }),
    channel: vi.fn(() => { const c = { on: () => c, subscribe: () => c, unsubscribe: vi.fn() }; return c; }),
    removeChannel: vi.fn(),
    auth: {
      setSession: vi.fn(),
      verifyOtp: vi.fn(),
    },
    functions: {
      invoke: vi.fn(),
    },
  },
}));

// ── Mixpanel mock ────────────────────────────────────────────────────────────

vi.mock('@/lib/mixpanel', () => ({
  analytics: { track: vi.fn() },
}));

// ── Heavy sub-component mocks ────────────────────────────────────────────────

vi.mock('@/app/components/letters/letter-cover', () => ({
  LetterCover: (p: { onOpen: () => void }) => <button onClick={() => p.onOpen()}>Open the Letter</button>,
}));
vi.mock('@/app/components/letters/letter-stale-terms-modal', () => ({
  LetterStaleTermsModal: () => null,
}));
vi.mock('@/app/components/letters/letter-completion-summary', () => ({
  LetterCompletionSummary: () => null,
}));
vi.mock('@/app/components/letters/letter-flow-content', () => ({
  LetterFlowContent: () => <div>the private text</div>,
}));
vi.mock('@/app/hooks/useLetterReadingState', () => ({
  useLetterReadingState: vi.fn().mockReturnValue({
    state: { stories: [], isComplete: false },
    currentPhase: 'story-read',
    nextStory: vi.fn(),
    tokenExpired: false,
    isLocalCompleted: false,
  }),
  loadState: vi.fn().mockReturnValue(null),
  loadLocalState: vi.fn().mockReturnValue(null),
}));
vi.mock('@/app/utils/letter-reading-utils', () => ({
  countTotalPoints: vi.fn().mockReturnValue(3),
  estimateReadingMinutes: vi.fn().mockReturnValue(5),
}));
vi.mock('@/app/data/points-service', () => ({
  pointsService: { setPosition: vi.fn(), removePosition: vi.fn() },
}));
vi.mock('@/app/components/layout/certificate-page-shell', () => ({
  CertificatePageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('@/components/ui/clarity-loader', () => ({
  ClarityPageLoader: () => <div data-testid="loader">Loading...</div>,
  ClarityLoader: () => <div data-testid="loader-sm" />,
}));
vi.mock('@/lib/constants', () => ({
  CURRENT_TERMS_VERSION: 'v1',
  ACCEPTED_TERMS_VERSIONS: ['v1'],
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }));

import { useAuth } from '@/auth';
import { getLetterForReading, getLetterForReadingByToken } from '@/app/data/letters-service';
import { LetterReadingPage } from '@/app/pages/letter-reading-page';

type Person = { id: string; email: string; name: string } | null;
const RECEIVER: Person = { id: 'receiver', email: 'receiver@fixture.claritypledge.com', name: 'Rea Receiver' };
const OTHER: Person = { id: 'other', email: 'other@fixture.claritypledge.com', name: 'Otto Other' };

let person: Person = null;
const letter = { id: LETTER_ID, sender_id: 'sender', sender_display_name: 'Sue Sender', mode: 'one-to-one', status: 'sealed' };
const snapshots = [{ letter_id: LETTER_ID, story_id: 's1', version_id: 'v1', position: 0, point_config: { storyText: 'text', storyTitle: 'title', points: [] } }];
const delivery = { id: DELIVERY_ID, letter_id: LETTER_ID, receiver_profile_id: 'receiver', receiver_name: 'Rea', status: 'opened', access_token_expires_at: null, completed_at: null };

/** The page with a given person signed in, and a way to swap the person as a sign-in link in the same tab does. */
function open(first: Person, url: string) {
  person = first;
  const page = () => (
    <MemoryRouter initialEntries={[url]}>
      <Routes><Route path="/letter/:id" element={<LetterReadingPage />} /></Routes>
    </MemoryRouter>
  );
  const view = render(page());
  return { becomes: (next: Person) => { person = next; view.rerender(page()); } };
}
const cover = () => screen.findByRole('button', { name: 'Open the Letter' });
const wrongAccount = () => screen.findByText(/different account|wasn't sent to you|not addressed to you/i);

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  vi.mocked(useAuth).mockImplementation(() => ({
    user: person, session: person ? { access_token: person.id } : null, sessionChecked: true, isLoading: false, signOut: vi.fn(),
  }) as unknown as ReturnType<typeof useAuth>);
  // As the server answers: the receiver reads their letter; anyone else gets nothing by account and a verdict by link.
  vi.mocked(getLetterForReading).mockImplementation(async () => (person?.id === 'receiver' ? { letter, snapshots, delivery } : null) as never);
  vi.mocked(getLetterForReadingByToken).mockImplementation(async () => (
    { letter, snapshots, delivery: { ...delivery, receiver_profile_id: null, is_intended_recipient: person ? person.id === 'receiver' : null } }) as never);
});
afterEach(cleanup);

const url = `/letter/${DELIVERY_ID}?token=t1`;
const openButton = () => screen.queryByRole('button', { name: 'Open the Letter' });
const linkReads = () => vi.mocked(getLetterForReadingByToken).mock.calls.length;

describe('P1935: a letter opened through its link while nobody is signed in', () => {
  it('someone it is not addressed to signs in: the link is not theirs, and the letter is gone', async () => {
    const tab = open(null, url);
    await cover();
    tab.becomes(OTHER);
    await wrongAccount();
    expect(openButton()).toBeNull();
  });

  it('its receiver signs in: asked once more, and the letter never leaves the screen', async () => {
    const tab = open(null, url);
    const before = await cover();
    tab.becomes(RECEIVER);
    await waitFor(() => expect(linkReads()).toBe(2));
    await Promise.resolve();
    expect(openButton()).toBe(before);
    expect(getLetterForReading).not.toHaveBeenCalled();
  });

  it('its receiver signs in after changing their address: the letter is linked to them, so it stays', async () => {
    const tab = open(null, url);
    const before = await cover();
    vi.mocked(getLetterForReadingByToken).mockResolvedValueOnce(
      { letter, snapshots, delivery: { ...delivery, receiver_profile_id: 'receiver', is_intended_recipient: false } } as never);
    tab.becomes(RECEIVER);
    await waitFor(() => expect(linkReads()).toBe(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(openButton()).toBe(before);
  });

  it('someone else signs in and opens it before the answer: the text goes when the answer comes', async () => {
    const tab = open(null, url);
    await cover();
    let answer: (v: unknown) => void = () => {};
    vi.mocked(getLetterForReadingByToken).mockImplementationOnce(() => new Promise((r) => { answer = r; }) as never);
    tab.becomes(OTHER);
    // The button does nothing until the terms check has answered, so it is pressed until the letter opens.
    await waitFor(() => {
      const button = openButton();
      if (button) fireEvent.click(button);
      expect(screen.getByText('the private text')).toBeInTheDocument();
    });
    answer({ letter, snapshots, delivery: { ...delivery, is_intended_recipient: false } });
    await wrongAccount();
    expect(screen.queryByText('the private text')).toBeNull();
  });

  it('an answer that comes after they signed out again changes nothing', async () => {
    const tab = open(null, url);
    const before = await cover();
    let answer: (v: unknown) => void = () => {};
    vi.mocked(getLetterForReadingByToken).mockImplementationOnce(() => new Promise((r) => { answer = r; }) as never);
    tab.becomes(OTHER);
    await waitFor(() => expect(linkReads()).toBe(2));
    tab.becomes(null);
    answer({ letter, snapshots, delivery: { ...delivery, is_intended_recipient: false } });
    await new Promise((r) => setTimeout(r, 20));
    expect(openButton()).toBe(before);
  });

  it('a check that cannot be answered leaves the letter up', async () => {
    const tab = open(null, url);
    const before = await cover();
    vi.mocked(getLetterForReadingByToken).mockRejectedValueOnce(new Error('offline'));
    tab.becomes(OTHER);
    await waitFor(() => expect(linkReads()).toBe(2));
    await new Promise((r) => setTimeout(r, 20));
    expect(openButton()).toBe(before);
  });
});

it('a letter loaded for a signed-in reader is not asked about again', async () => {
  open(RECEIVER, url);
  await cover();
  await new Promise((r) => setTimeout(r, 20));
  expect(linkReads()).toBe(0);
});
