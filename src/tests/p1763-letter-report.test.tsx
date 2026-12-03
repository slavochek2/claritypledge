// @vitest-environment jsdom
/**
 * @file p1763-letter-report.test.tsx
 * @description P1763: Report on a letter as its signed-in receiver reads it. The real reading surface
 * (LetterFlowContent, walk) and the real completed screen (LetterCompletionSummary) show the dots to the
 * receiver only; the form opens with kind `letter` and the letter's id (not the delivery's).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/lib/confetti', () => ({ triggerConfetti: vi.fn() }));
vi.mock('sonner', () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
const userRef = vi.hoisted(() => ({ current: null as null | { id: string; name: string } }));
vi.mock('@/auth', () => ({
  useAuth: () => ({ user: userRef.current, session: userRef.current ? { user: userRef.current } : null }),
}));

import { LetterReportMenu } from '@/app/components/letters/letter-report-menu';
import { LetterCompletionSummary } from '@/app/components/letters/letter-completion-summary';
import { LetterFlowContent } from '@/app/components/letters/letter-flow-content';
import { useLetterReadingState } from '@/app/hooks/useLetterReadingState';
import { itemPathOf } from '@/app/data/reports';
import { REPORT_TITLE } from '@/app/content/report-copy';
import type { LetterStorySnapshot } from '@/app/types';

const LETTER = 'letter-id-1';
const DELIVERY = 'delivery-id-1';
const SENDER = 'sender-id-1';
const RECEIVER = 'receiver-id-1';
const DOTS = /more actions for this letter/i;

const SNAPSHOT: LetterStorySnapshot = {
  letter_id: LETTER,
  story_id: 'story-id-1',
  version_id: 'version-id-1',
  position: 0,
  visibility: 'public',
  point_config: { storyText: 'Story text', lead_count: 0, points: [{ id: 'point-id-1', text: 'Point one', authorPosition: 'agree' }] },
};

/** undefined = a public letter; null = a delivery nobody has claimed. */
const target = (receiverId?: string | null) => ({
  letter: { id: LETTER, sender_id: SENDER },
  delivery: receiverId === undefined ? undefined : { receiver_profile_id: receiverId },
});

function Flow({ receiverId }: { receiverId?: string | null }) {
  const readingState = useLetterReadingState({
    deliveryId: DELIVERY,
    senderId: SENDER,
    snapshots: [SNAPSHOT],
    previewMode: true,
  });
  return (
    <LetterFlowContent
      snapshots={[SNAPSHOT]}
      senderName="Sam"
      senderProfileOwner={{ id: SENDER, name: 'Sam', avatarColor: 'blue', hasPledged: false }}
      readingState={readingState}
      letterMode="one-to-one"
      report={target(receiverId)}
      renderCompletion={() => null}
      onStoryRated={() => undefined}
    />
  );
}

const summary = (receiverId?: string | null) => (
  <MemoryRouter>
    <LetterCompletionSummary
      deliveryId={DELIVERY}
      report={target(receiverId)}
      letterData={{ snapshots: [{ story_id: 's' }], senderName: 'Sam', mode: 'one-to-one' }}
      isAuthenticated
      senderName="Sam"
    />
  </MemoryRouter>
);

beforeEach(() => {
  cleanup();
  rpc.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  userRef.current = { id: RECEIVER, name: 'Rae' };
});

describe('LetterReportMenu', () => {
  const menu = (receiverId?: string | null) => (
    <LetterReportMenu report={target(receiverId)} />
  );

  it('shows to the receiver, hides from the sender, from a signed-out reader and from another account', () => {
    const { rerender } = render(menu(RECEIVER));
    expect(screen.getByRole('button', { name: DOTS }).className).toContain('min-h-11');
    userRef.current = { id: SENDER, name: 'Sam' };
    rerender(menu(RECEIVER));
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
    userRef.current = null;
    rerender(menu(RECEIVER));
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
    userRef.current = { id: 'other-id-1', name: 'Oz' };
    rerender(menu(RECEIVER));
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
  });

  it('on a public letter (no receiver id) shows to a signed-in non-sender only', () => {
    const { rerender } = render(menu(undefined));
    expect(screen.getByRole('button', { name: DOTS })).toBeTruthy();
    userRef.current = { id: SENDER, name: 'Sam' };
    rerender(menu(undefined));
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
  });

  it('hides on a delivery nobody has claimed, which the server would refuse', () => {
    render(menu(null));
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
  });

  it('opens the form with kind letter and the letter id, sends no request on open, and returns focus to the dots', async () => {
    rpc.mockResolvedValue({ data: [{ ok: true, reference: 'R-1', code: 'sent' }], error: null });
    const user = userEvent.setup();
    render(menu(RECEIVER));
    const dots = screen.getByRole('button', { name: DOTS });
    await user.click(dots);
    await user.click(await screen.findByRole('menuitem', { name: 'Report' }));
    expect(await screen.findByText(REPORT_TITLE.letter)).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
    await user.click(screen.getByRole('radio', { name: /spam/i }));
    await user.click(screen.getByRole('button', { name: /send report/i }));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    const [fn, args] = rpc.mock.calls[0] as [string, { p_kind: string; p_item_id: string }];
    expect(fn).toBe('submit_report');
    expect(args).toMatchObject({ p_kind: 'letter', p_item_id: LETTER });
    expect(args.p_item_id).not.toBe(DELIVERY);
    const closers = await screen.findAllByRole('button', { name: /^close$/i });
    await user.click(closers[0]!);
    await waitFor(() => expect(document.activeElement).toBe(dots));
  });

  it('has no in-app route for a letter', () => {
    expect(itemPathOf('letter', LETTER)).toBeNull();
  });
});

describe('real reading surface (walk)', () => {
  it('receiver sees the dots', () => {
    render(<Flow receiverId={RECEIVER} />);
    expect(screen.getByRole('button', { name: DOTS })).toBeTruthy();
  });
  it('a signed-in stranger sees the dots on a public letter, not on a delivered one', () => {
    userRef.current = { id: 'other-id-1', name: 'Oz' };
    const { unmount } = render(<Flow />);
    expect(screen.getByRole('button', { name: DOTS })).toBeTruthy();
    unmount();
    render(<Flow receiverId={RECEIVER} />);
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
  });
  it('sender and signed-out reader do not', () => {
    userRef.current = { id: SENDER, name: 'Sam' };
    const { unmount } = render(<Flow receiverId={RECEIVER} />);
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
    unmount();
    userRef.current = null;
    render(<Flow receiverId={RECEIVER} />);
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
  });
});

describe('real completed screen', () => {
  it('receiver sees the dots; sender and signed-out do not', () => {
    const { unmount } = render(summary(RECEIVER));
    expect(screen.getByRole('button', { name: DOTS })).toBeTruthy();
    unmount();
    userRef.current = { id: SENDER, name: 'Sam' };
    const second = render(summary(RECEIVER));
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
    second.unmount();
    userRef.current = null;
    render(summary(RECEIVER));
    expect(screen.queryByRole('button', { name: DOTS })).toBeNull();
  });
});
