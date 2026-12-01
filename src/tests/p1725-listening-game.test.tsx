/**
 * @file p1725-listening-game.test.tsx
 * @description Unit & component tests for P1725 (The Listening Game inside our own call):
 * UI Contract strings verbatim, RoleCard pause band & compact layout, CallTileView cards/ring/opted-out
 * invisibility, ListeningRoundThreadView pair vs watcher permissions, PointListeningResult, and chat preview mappers.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { RoleCard, getRoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import { ROLE_CARDS } from '@/app/prototypes/events/prep/listening-game';
import { CallTileView } from '@/app/components/calls/call-tile';
import { ListeningRoundBar } from '@/app/components/calls/ListeningRoundBar';
import { ListeningRoundThreadView } from '@/app/pages/chat/call/ListeningRoundThreadView';
import { PointListeningResult } from '@/app/pages/chat/call/PointListeningResult';
import { ListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { InCallOptInSheet } from '@/app/components/calls/InCallOptInSheet';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { asSystemKind } from '@/app/data/chat-snapshot';
import {
  getConversationListeningState,
  getListeningRoundByRoot,
  getPointListeningSummaries,
  isHiddenTabDeferredError,
  parseListeningRoundLine,
  listeningRoundPreviewText,
  getParticipantCardSide,
  mergeListeningCheck,
  mergeListeningRound,
  type ListeningCheck,
  type ListeningRound,
} from '@/app/data/call-listening-game';
import { applyRoomMemberRealtimePatch } from '@/app/hooks/use-listening-roster';
import { messageSummary } from '@/app/pages/chat/chat-text';
import { listPreview } from '@/app/pages/chat/chat-preview';
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import type { ChatSummary } from '@/app/data/chat-service';

afterEach(cleanup);

const AUTHORS: Record<string, ChatAuthor> = {
  u1: { id: 'u1', name: 'Elif', slug: 'elif', avatarUrl: null, avatarColor: null, hasPledged: true },
  u2: { id: 'u2', name: 'Tessa', slug: 'tessa', avatarUrl: null, avatarColor: null, hasPledged: true },
  u3: { id: 'u3', name: 'Oskar', slug: 'oskar', avatarUrl: null, avatarColor: null, hasPledged: true },
  u4: { id: 'u4', name: 'Sofie', slug: 'sofie', avatarUrl: null, avatarColor: null, hasPledged: false },
};

function makeRound(over: Partial<ListeningRound> = {}): ListeningRound {
  return {
    id: 'r1',
    callId: 'call1',
    conversationId: 'conv1',
    eventId: 'ev1',
    threadRootId: 'root1',
    pointId: null,
    starterId: 'u1',
    partnerId: 'u2',
    speakerId: 'u1',
    listenerId: 'u2',
    speakerCard: 'speaker',
    listenerCard: 'listener',
    status: 'active',
    declineReason: null,
    paused: false,
    pausedBy: null,
    pausedAt: null,
    currentCheckIndex: 1,
    lastRingBy: null,
    lastRingAt: null,
    ringSeq: 0,
    endedBy: null,
    endReason: null,
    createdAt: '2026-12-01T10:00:00Z',
    acceptedAt: '2026-12-01T10:00:10Z',
    endedAt: null,
    ...over,
  };
}

function makeCheck(over: Partial<ListeningCheck> = {}): ListeningCheck {
  return {
    id: 'chk1',
    roundId: 'r1',
    conversationId: 'conv1',
    checkIndex: 1,
    askedBy: 'u2',
    speakerId: 'u1',
    listenerId: 'u2',
    speakerAnswered: false,
    listenerAnswered: false,
    speakerRating: null,
    listenerRating: null,
    verifiedUnderstanding: null,
    ratingGap: null,
    revealedAt: null,
    createdAt: '2026-12-01T10:00:10Z',
    ...over,
  };
}

function makeGame(over: Partial<ListeningGameState> = {}): ListeningGameState {
  const noop = vi.fn().mockResolvedValue(undefined);
  return {
    enabled: true,
    eventId: 'ev1',
    hostId: 'u3',
    isHost: false,
    optedInIds: new Set(['u1', 'u2', 'u3']),
    selfOptedIn: true,
    rosterLoaded: true,
    selfRoomMemberId: 'm1',
    openRound: null,
    activeRound: null,
    rounds: [],
    checksByRound: new Map(),
    draftRole: null,
    pendingPointId: null,
    ringingUserId: null,
    busyAction: null,
    tapOwnCardDown: vi.fn(),
    cancelDraft: vi.fn(),
    startFromPoint: vi.fn(),
    pickPartner: noop,
    accept: noop,
    decline: noop,
    cancelPending: noop,
    flipOwnCard: noop,
    togglePause: noop,
    ring: noop,
    submitRating: noop,
    askAgain: noop,
    endRound: noop,
    endOnLeave: noop,
    optInFromCall: vi.fn().mockResolvedValue(true),
    refresh: noop,
    ...over,
  };
}

function makeTile(id: string, name: string, over: Partial<CallTile> = {}): CallTile {
  return {
    identity: id,
    name,
    isLocal: false,
    isSpeaking: false,
    micMuted: false,
    video: null,
    ...over,
  };
}

describe('P1725 UI Contract strings and RoleCard reuse', () => {
  it('matches every UI Contract string verbatim', () => {
    expect(LISTENING_GAME_UI.speakerQuestion('Tessa')).toBe('How well do you think Tessa understands you?');
    expect(LISTENING_GAME_UI.listenerQuestion('Elif')).toBe('How well do you think you understand Elif?');
    expect(LISTENING_GAME_UI.answeredHidden).toBe('Answered · hidden');
    expect(LISTENING_GAME_UI.verifiedResult(3, 5, 8, 3)).toBe(
      'Verified shared understanding 3 · 5 points gap · the lower of 8 and 3',
    );
    expect(LISTENING_GAME_UI.endRound).toBe('End round');
    expect(LISTENING_GAME_UI.modeName).toBe('listening round');
  });

  it('reuses ROLE_CARDS colours (#C2410C speaker, #1864AB listener) and typographic wording', () => {
    expect(ROLE_CARDS.sides[0].color).toBe('#C2410C');
    expect(ROLE_CARDS.sides[1].color).toBe('#1864AB');

    const { rerender } = render(<RoleCard side={getRoleCardSide('speaker')} showPauseBand />);
    expect(screen.getByTestId('role-card-speaker')).toHaveTextContent('I AM SPEAKER');
    expect(screen.getByTestId('role-card-speaker')).toHaveTextContent('Your job:');
    expect(screen.getByTestId('role-card-speaker')).toHaveTextContent('Explain back what I mean.');
    expect(screen.getByTestId('role-card-speaker')).toHaveTextContent('Ask me open questions.');
    expect(screen.queryByTestId('role-card-pause-band')).toBeNull();
    expect(screen.getByTestId('role-card-pause-parked')).toBeInTheDocument();

    rerender(<RoleCard side={getRoleCardSide('listener')} paused pausedLabel="Game paused" showPauseBand />);
    expect(screen.getByTestId('role-card-listener')).toHaveTextContent(
      'Ask me, “How well do you think you understand me, from 0 to 10?”',
    );
    expect(screen.getByTestId('role-card-pause-band')).toHaveTextContent('Game paused');
  });

  it('renders compact RoleCard with pause band for narrow mobile tiles', () => {
    render(<RoleCard side={getRoleCardSide('listener')} paused pausedLabel="Game paused" compact />);
    expect(screen.getByTestId('role-card-listener')).toHaveAttribute('data-paused', 'true');
    expect(screen.getByTestId('role-card-pause-band')).toHaveTextContent('Game paused');
  });
});

describe('P1725 CallTileView cards, opted-out invisibility, flip, and ring', () => {
  it('renders card-down for opted-in tiles and NOTHING for opted-out tiles (no card, no label, no mark)', () => {
    const { rerender } = render(
      <CallTileView
        tile={makeTile('u1', 'Elif', { isLocal: true })}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{
          hasCard: true,
          cardSide: null,
          paused: false,
          canTapCard: true,
          showRingButton: false,
          isRinging: false,
        }}
      />,
    );
    expect(screen.getByTestId('tile-card-down')).toBeInTheDocument();
    expect(screen.queryByTestId('tile-ring-button')).toBeNull();

    rerender(
      <CallTileView
        tile={makeTile('u4', 'Sofie')}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{
          hasCard: false,
          cardSide: null,
          paused: false,
          canTapCard: false,
          showRingButton: false,
          isRinging: false,
        }}
      />,
    );
    expect(screen.queryByTestId('tile-card-down')).toBeNull();
    expect(screen.queryByTestId('tile-role-card-button')).toBeNull();
    expect(screen.queryByTestId('tile-role-card-view')).toBeNull();
    expect(screen.queryByTestId('tile-ring-button')).toBeNull();
    expect(screen.getByTestId('call-tile')).not.toHaveTextContent(/opt/i);
  });

  it('shows Ring button on opted-out tile during an active round with zero opted-out mark', () => {
    const onRing = vi.fn();
    render(
      <CallTileView
        tile={makeTile('u4', 'Sofie')}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{
          hasCard: false,
          cardSide: null,
          paused: false,
          canTapCard: false,
          showRingButton: true,
          isRinging: true,
          onRing,
        }}
      />,
    );
    fireEvent.click(screen.getByTestId('tile-ring-button'));
    expect(onRing).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('tile-ring-indicator')).toHaveTextContent('Bell rung');
    expect(screen.getByTestId('call-tile')).not.toHaveTextContent(/opt/i);
  });

  it('renders flip button ONLY for wearer on their own active card, non-interactive view for others', () => {
    const onTap = vi.fn();
    const { rerender } = render(
      <CallTileView
        tile={makeTile('u1', 'Elif', { isLocal: true })}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{
          hasCard: true,
          cardSide: 'speaker',
          paused: false,
          canTapCard: true,
          onTapCard: onTap,
          showRingButton: true,
          isRinging: false,
        }}
      />,
    );
    fireEvent.click(screen.getByTestId('tile-role-card-button'));
    expect(onTap).toHaveBeenCalledTimes(1);

    rerender(
      <CallTileView
        tile={makeTile('u2', 'Tessa')}
        speakingLabel="Speaking"
        mutedLabel="Muted"
        listening={{
          hasCard: true,
          cardSide: 'listener',
          paused: false,
          canTapCard: false,
          showRingButton: true,
          isRinging: false,
        }}
      />,
    );
    expect(screen.queryByTestId('tile-role-card-button')).toBeNull();
    expect(screen.getByTestId('tile-role-card-view')).toBeInTheDocument();
  });
});

describe('P1725 ListeningRoundBar partner filtering and distinct Pause game label', () => {
  it('offers ONLY opted-in participants when picking a partner (never opted-out)', () => {
    const pickPartner = vi.fn().mockResolvedValue(undefined);
    const game = makeGame({ draftRole: 'speaker', pickPartner });
    const tiles = [
      makeTile('u1', 'Elif', { isLocal: true }),
      makeTile('u2', 'Tessa'),
      makeTile('u3', 'Oskar'),
      makeTile('u4', 'Sofie'),
    ];
    render(
      <ListeningRoundBar
        game={game}
        tiles={tiles}
        userId="u1"
        authorNames={{ u1: 'Elif', u2: 'Tessa', u3: 'Oskar', u4: 'Sofie' }}
        onOpenRoundThread={vi.fn()}
        onOpenOptIn={vi.fn()}
      />,
    );
    expect(screen.getByTestId('listening-pick-partner-u2')).toBeInTheDocument();
    expect(screen.getByTestId('listening-pick-partner-u3')).toBeInTheDocument();
    expect(screen.queryByTestId('listening-pick-partner-u4')).toBeNull();
    expect(screen.queryByTestId('listening-pick-partner-u1')).toBeNull();
  });

  it('uses "Pause game" / "Resume game" distinct from capture bar Pause, and shows End round to host watcher', () => {
    const activeRound = makeRound();
    const game = makeGame({ activeRound, openRound: activeRound, isHost: true });
    const tiles = [makeTile('u1', 'Elif'), makeTile('u2', 'Tessa'), makeTile('u3', 'Oskar')];
    const { rerender } = render(
      <ListeningRoundBar
        game={game}
        tiles={tiles}
        userId="u3"
        authorNames={{ u1: 'Elif', u2: 'Tessa', u3: 'Oskar' }}
        onOpenRoundThread={vi.fn()}
        onOpenOptIn={vi.fn()}
      />,
    );
    expect(screen.getByTestId('listening-pause-toggle')).toHaveTextContent('Pause game');
    expect(screen.getByTestId('listening-host-end-round')).toHaveTextContent('End round');

    const pausedRound = makeRound({ paused: true, pausedBy: 'u3' });
    rerender(
      <ListeningRoundBar
        game={makeGame({ activeRound: pausedRound, openRound: pausedRound, isHost: true })}
        tiles={tiles}
        userId="u3"
        authorNames={{ u1: 'Elif', u2: 'Tessa', u3: 'Oskar' }}
        onOpenRoundThread={vi.fn()}
        onOpenOptIn={vi.fn()}
      />,
    );
    expect(screen.getByTestId('listening-pause-toggle')).toHaveTextContent('Resume game');
  });
});

describe('P1725 ListeningRoundThreadView pair actions vs watcher zero buttons', () => {
  it('shows Accept / Decline with reason to partner, Cancel to starter, and ZERO buttons to watcher when pending', () => {
    const pending = makeRound({ status: 'pending', acceptedAt: null, currentCheckIndex: 0 });
    const decline = vi.fn().mockResolvedValue(undefined);
    const game = makeGame({ openRound: pending, rounds: [pending], decline });

    // Watcher sees ZERO buttons
    const { rerender } = render(
      <ListeningGameContext.Provider value={{ game }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u3" authors={AUTHORS} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getByTestId('listening-round-thread').querySelectorAll('button')).toHaveLength(0);

    // Partner sees Accept and Decline with reason
    rerender(
      <ListeningGameContext.Provider value={{ game }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u2" authors={AUTHORS} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getByTestId('listening-round-request')).toHaveTextContent(
      'Elif requests you to step into the role of Listener',
    );
    fireEvent.click(screen.getByTestId('listening-decline-open-button'));
    fireEvent.change(screen.getByTestId('listening-decline-reason-input'), {
      target: { value: 'Not ready right now' },
    });
    fireEvent.click(screen.getByTestId('listening-decline-submit-button'));
    expect(decline).toHaveBeenCalledWith('r1', 'Not ready right now');
  });

  it('shows simultaneous questions, Answered · hidden, multi-check journey, and ZERO buttons for watchers', () => {
    const active = makeRound({ currentCheckIndex: 2 });
    const chk1 = makeCheck({
      id: 'c1',
      checkIndex: 1,
      speakerAnswered: true,
      listenerAnswered: true,
      speakerRating: 8,
      listenerRating: 3,
      verifiedUnderstanding: 3,
      ratingGap: 5,
      revealedAt: '2026-12-01T10:02:00Z',
    });
    const chk2Pending = makeCheck({
      id: 'c2',
      checkIndex: 2,
      speakerAnswered: true,
      listenerAnswered: false,
    });
    const game = makeGame({
      openRound: active,
      activeRound: active,
      rounds: [active],
      checksByRound: new Map([['r1', [chk1, chk2Pending]]]),
    });

    // Speaker already answered check 2 -> sees "Answered · hidden" + revealed check 1
    const { rerender } = render(
      <ListeningGameContext.Provider value={{ game }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u1" authors={AUTHORS} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getByTestId('listening-answered-hidden')).toHaveTextContent('Answered · hidden');
    expect(screen.getByTestId('listening-verified-line')).toHaveTextContent(
      'Verified shared understanding 3 · 5 points gap · the lower of 8 and 3',
    );
    expect(screen.getByTestId('listening-end-round-button')).toHaveTextContent('End round');

    // Listener has NOT answered check 2 -> sees listener's own question
    rerender(
      <ListeningGameContext.Provider value={{ game }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u2" authors={AUTHORS} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getByText('How well do you think you understand Elif?')).toBeInTheDocument();

    // Watcher sees check 1 result + Answered · hidden status, and ZERO buttons
    rerender(
      <ListeningGameContext.Provider value={{ game }}>
        <ListeningRoundThreadView conversationId="conv1" rootId="root1" viewerId="u3" authors={AUTHORS} />
      </ListeningGameContext.Provider>,
    );
    expect(screen.getByTestId('listening-watcher-pending')).toHaveTextContent('Answered · hidden');
    expect(screen.getByTestId('listening-round-thread').querySelectorAll('button')).toHaveLength(0);
  });
});

describe('P1725 PointListeningResult & chat preview parsing', () => {
  it('displays persisted verified understanding and multi-check progression on point cards', () => {
    const c1 = makeCheck({
      id: 'c1',
      checkIndex: 1,
      speakerAnswered: true,
      listenerAnswered: true,
      speakerRating: 8,
      listenerRating: 3,
      verifiedUnderstanding: 3,
      ratingGap: 5,
      revealedAt: '2026-12-01T10:02:00Z',
    });
    const c2 = makeCheck({
      id: 'c2',
      checkIndex: 2,
      speakerAnswered: true,
      listenerAnswered: true,
      speakerRating: 9,
      listenerRating: 6,
      verifiedUnderstanding: 6,
      ratingGap: 3,
      revealedAt: '2026-12-01T10:05:00Z',
    });
    render(
      <PointListeningResult
        pointId="pt1"
        summaries={[
          {
            pointId: 'pt1',
            roundId: 'r1',
            threadRootId: 'root1',
            speakerId: 'u1',
            listenerId: 'u2',
            status: 'ended',
            checks: [c1, c2],
            lastVerified: c2,
          },
        ]}
        canStartRound
        onStartRound={vi.fn()}
      />,
    );
    expect(screen.getByTestId('point-listening-verified')).toHaveTextContent(
      'Verified shared understanding 6 · 3 points gap · the lower of 9 and 6',
    );
    expect(screen.getByTestId('point-listening-history')).toHaveTextContent('8 · 3 → 9 · 6');
    expect(screen.getByTestId('point-start-listening-round-pt1')).toHaveTextContent('Start a listening round');
  });

  it('never leaks raw JSON in chat previews or summaries and preserves monotonic merges + pending card up', () => {
    const body = JSON.stringify({
      round_id: 'r1',
      starter_id: 'u1',
      partner_id: 'u2',
      speaker_id: 'u1',
      listener_id: 'u2',
      point_id: null,
    });
    expect(parseListeningRoundLine(body)?.roundId).toBe('r1');
    expect(listeningRoundPreviewText(body, 'Elif', 'Tessa')).toBe('Elif started a listening round with Tessa');
    expect(
      messageSummary({
        body,
        isDeleted: false,
        attachmentKind: null,
        kind: 'message',
        audio: null,
        systemKind: 'listening_round',
      }),
    ).toBe('Listening round');
    const summary = {
      conversationId: 'conv1',
      kind: 'event',
      lastMessage: {
        id: 'm1',
        authorId: 'u1',
        authorName: 'Elif',
        body,
        kind: 'message',
        isDeleted: false,
        createdAt: '2026-12-01T10:00:00Z',
        systemKind: 'listening_round',
      },
    } as unknown as ChatSummary;
    expect(listPreview(summary, 'u2').text).toBe('Elif started a listening round');
    expect(getParticipantCardSide(makeRound({ speakerCard: 'listener' }), 'u1')).toBe('listener');
    // Starter card stays UP while pending; invitee stays down until accept
    expect(getParticipantCardSide(makeRound({ status: 'pending', starterId: 'u1', partnerId: 'u2', speakerId: 'u1', listenerId: 'u2' }), 'u1')).toBe('speaker');
    expect(getParticipantCardSide(makeRound({ status: 'pending', starterId: 'u1', partnerId: 'u2', speakerId: 'u1', listenerId: 'u2' }), 'u2')).toBeNull();
    expect(asSystemKind('listening_round')).toBe('listening_round');
  });

  it('enforces monotonic merge on checks and rounds (delayed response cannot undo a reveal, flip, pause, or end)', () => {
    const revealed = makeCheck({ speakerAnswered: true, listenerAnswered: true, speakerRating: 8, listenerRating: 3, verifiedUnderstanding: 3, ratingGap: 5, revealedAt: '2026-12-01T10:02:00Z' });
    const stalePreReveal = makeCheck({ speakerAnswered: true, listenerAnswered: false, revealedAt: null });
    expect(mergeListeningCheck(revealed, stalePreReveal)).toBe(revealed);

    const ended = makeRound({ status: 'ended', endedAt: '2026-12-01T10:05:00Z', endReason: 'ended', stateVersion: 5 });
    const staleActive = makeRound({ status: 'active', endedAt: null, stateVersion: 4 });
    expect(mergeListeningRound(ended, staleActive)).toBe(ended);

    const newerFlip = makeRound({ speakerCard: 'listener', paused: false, stateVersion: 4 });
    const olderFlip = makeRound({ speakerCard: 'speaker', paused: true, stateVersion: 3 });
    expect(mergeListeningRound(newerFlip, olderFlip)).toBe(newerFlip);
  });

  it('ListeningRoundBar shows neutral starter-partner copy to third-party watchers on pending round', () => {
    const pendingRound = makeRound({ status: 'pending', starterId: 'u1', partnerId: 'u2', speakerId: 'u1', listenerId: 'u2' });
    const game = makeGame({ openRound: pendingRound, activeRound: null });
    render(
      <ListeningRoundBar
        game={game}
        tiles={[]}
        userId="u3"
        authorNames={{ u1: 'Elif', u2: 'Tessa', u3: 'Oskar' }}
        onOpenRoundThread={vi.fn()}
        onOpenOptIn={vi.fn()}
      />,
    );
    expect(screen.getByTestId('listening-pending-bar')).toHaveTextContent('Elif started a listening round with Tessa');
    expect(screen.getByTestId('listening-pending-bar')).not.toHaveTextContent(/Waiting for/i);
  });

  it('ComprehensionRatingCard with hideSubmitUntilSelected hides Submit until a rating is picked', () => {
    const onSelect = vi.fn();
    render(<ComprehensionRatingCard question="How well?" onSelect={onSelect} hideSubmitUntilSelected submitLabel="Submit" />);
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Rate 7' }));
    const submit = screen.getByRole('button', { name: 'Submit' });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    expect(onSelect).toHaveBeenCalledWith(7);
  });

  it('InCallOptInSheet recovers from opt-in failure, submits rating on step 2, and closes cleanly on Escape', async () => {
    const onClose = vi.fn();
    const onOptIn = vi
      .fn()
      .mockRejectedValueOnce(new Error('network offline'))
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true);
    const { rerender } = render(<InCallOptInSheet open onClose={onClose} onOptIn={onOptIn} />);
    fireEvent.click(screen.getByTestId('in-call-opt-in-confirm'));
    expect(await screen.findByTestId('in-call-opt-in-error')).toHaveTextContent('network offline');
    // Escape closes dialog without bubbling to CallScreen
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    // Reopen, confirm succeeds -> moves focus into dialog for step 2 and submits rating
    rerender(<InCallOptInSheet open={false} onClose={onClose} onOptIn={onOptIn} />);
    rerender(<InCallOptInSheet open onClose={onClose} onOptIn={onOptIn} />);
    fireEvent.click(screen.getByTestId('in-call-opt-in-confirm'));
    const rate8 = await screen.findByRole('button', { name: 'Rate 8' });
    fireEvent.click(rate8);
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    await vi.waitFor(() => expect(onOptIn).toHaveBeenLastCalledWith(8));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('all three listening loaders throw HiddenTabDeferredError when document is hidden (metered-services rule 3)', async () => {
    const prev = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      await expect(getConversationListeningState('conv1')).rejects.toSatisfy(isHiddenTabDeferredError);
      await expect(getListeningRoundByRoot('conv1', 'root1')).rejects.toSatisfy(isHiddenTabDeferredError);
      await expect(getPointListeningSummaries('conv1', ['pt1'])).rejects.toSatisfy(isHiddenTabDeferredError);
    } finally {
      if (prev) Object.defineProperty(document, 'visibilityState', prev);
      else delete (document as unknown as { visibilityState?: string }).visibilityState;
    }
  });

  it('applyRoomMemberRealtimePatch updates optedInIds in memory with zero REST fan-out', () => {
    const initial = new Set(['u1']);
    const added = applyRoomMemberRealtimePatch(initial, { profile_id: 'u2', opted_in: true });
    expect(added.has('u2')).toBe(true);
    expect(added.has('u1')).toBe(true);
    // Unchanged opt-in preserves referential identity (no redundant re-render)
    expect(applyRoomMemberRealtimePatch(added, { profile_id: 'u2', opted_in: true })).toBe(added);
    const removed = applyRoomMemberRealtimePatch(added, { profile_id: 'u2', opted_in: false });
    expect(removed.has('u2')).toBe(false);
    expect(removed.has('u1')).toBe(true);
  });
});
