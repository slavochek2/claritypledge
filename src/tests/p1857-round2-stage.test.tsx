/**
 * P1857 round 2 (approved 2026-12-17): the call stage. D35, a desktop call of two: the other person large and you in the
 * corner, or side by side as chosen in More. D38, the caller's screen while it rings: their own camera full screen at
 * full brightness. Plus the way back to your round (D22: none for a desktop request).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CallStage } from '@/app/components/calls/CallStage';
import { CallMoreSheet } from '@/app/components/calls/room/CallMoreSheet';
import { fakeCall, fakeCtx } from '@/tests/helpers/p1711-call-fakes';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { duoOnStage, setDuoLayout } from '@/app/components/calls/duo-layout';
import { roundStateWord } from '@/app/components/calls/room/room-step';
import { RoomAskPair } from '@/app/components/calls/room/RoomAskPair';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ListeningRound } from '@/app/data/call-listening-types';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

vi.mock('@/app/components/calls/call-share-layout', () => ({ useSharePhoneLayout: () => false }));

const me: CallTile = { identity: 'me', name: 'Me', isLocal: true, isSpeaking: false, micMuted: false, video: null };
const ana: CallTile = { identity: 'ana', name: 'Ana', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const callOf = (tiles: CallTile[]) => ({ tiles, share: null, sharing: false, sharePending: false, shareRefused: false, canShare: true, toggleShare: vi.fn(), status: 'in-call' }) as unknown as UseCall;
const game = { enabled: true, activeRound: null, openRound: null, optedInIds: new Set<string>(), checksByRound: new Map() } as unknown as ListeningGameState;
const roomModel = { mode: 'direct', direct: true, name: 'Ana', conversationId: 'c1', status: '0:42', message: null } as unknown as ScreenModel;
const ringing = { mode: 'ringing', direct: true, name: 'Ana Test', conversationId: 'c1', status: 'Ringing…', message: null } as unknown as ScreenModel;
const stream = () => ({ id: 's1', getTracks: () => [], getVideoTracks: () => [] }) as unknown as MediaStream;

afterEach(() => {
  cleanup();
  act(() => setDuoLayout('spotlight'));
  localStorage.clear();
});

describe('D35: a desktop call of two', () => {
  const stage = (over: { tiles?: CallTile[]; pinned?: string[] } = {}) =>
    render(<CallStage model={roomModel} call={callOf(over.tiles ?? [me, ana])} preview={null} onOk={vi.fn()} listening={game} isDesktopOverride pinnedParticipantIds={over.pinned ?? []} />);

  it('shows the other person large and you in the bottom-right corner, as a phone does', () => {
    stage();
    const duo = screen.getByTestId('call-duo');
    expect(duo).toHaveAttribute('data-layout', 'spotlight');
    const self = screen.getByTestId('call-self-view');
    expect(self.className).toContain('absolute');
    expect(self.className).toContain('right-3');
    expect(self.className).toContain('bottom-3');
  });

  it('side by side, as chosen in More: two equal tiles, you on the right', () => {
    act(() => setDuoLayout('side-by-side'));
    stage();
    const duo = screen.getByTestId('call-duo');
    expect(duo).toHaveAttribute('data-layout', 'side-by-side');
    expect(duo.className).toContain('grid-cols-2');
    expect(screen.queryByTestId('call-self-view')).toBeNull();
  });

  it('the switch applies only where the stage draws two (control): a round, a third person or a shared screen hide it', () => {
    expect(duoOnStage(callOf([me, ana]), [])).toBe(true);
    expect(duoOnStage(callOf([me, ana]), ['me', 'ana'])).toBe(false);
    expect(duoOnStage(callOf([me, ana, { ...ana, identity: 'ben' }]), [])).toBe(false);
    expect(duoOnStage({ ...callOf([me, ana]), share: { isLocal: false } } as unknown as UseCall, [])).toBe(false);
  });
});

describe('D35: More switches the two-person layout, and the stage follows', () => {
  const more = (duoSwitch: boolean) => {
    const call = fakeCall({ status: 'in-call', share: null, sharing: false, sharePending: false, shareRefused: false, canShare: true, toggleShare: vi.fn() } as Partial<UseCall>);
    const sheets = { open: 'more' as const, show: vi.fn(), close: vi.fn(), hide: vi.fn() };
    render(<CallMoreSheet ctx={fakeCtx({ call })} transcribe={null} listening={{ enabled: false } as never} userId="u1" authorNames={{}} isDesktop sheets={sheets} onRecord={vi.fn()} onReviewPrinciple={vi.fn()} onOpenRound={vi.fn()} duoSwitch={duoSwitch} />);
    return sheets;
  };

  it('the row says Off, a press turns side by side on, closes More, and the stage shows it; again turns it off', () => {
    const sheets = more(true);
    const row = screen.getByTestId('more-side-by-side');
    expect(row).toHaveTextContent(CALL_SCREEN_COPY.sideBySide);
    expect(row).toHaveTextContent(CALL_SCREEN_COPY.off);
    fireEvent.click(row);
    expect(sheets.close).toHaveBeenCalled();
    expect(screen.getByTestId('more-side-by-side')).toHaveTextContent(CALL_SCREEN_COPY.on);
    render(<CallStage model={roomModel} call={callOf([me, ana])} preview={null} onOk={vi.fn()} listening={game} isDesktopOverride pinnedParticipantIds={[]} />);
    expect(screen.getByTestId('call-duo')).toHaveAttribute('data-layout', 'side-by-side');
    fireEvent.click(screen.getByTestId('more-side-by-side'));
    expect(screen.getByTestId('call-duo')).toHaveAttribute('data-layout', 'spotlight');
  });

  it('no switch where the stage does not draw two (control)', () => {
    more(false);
    expect(screen.queryByTestId('more-side-by-side')).toBeNull();
  });
});

describe('D38: the caller\'s screen while it rings', () => {
  it('camera on: your own camera fills the screen at full brightness, and the big picture in the middle is gone', () => {
    render(<CallStage model={ringing} call={callOf([])} preview={stream()} onOk={vi.fn()} />);
    const self = screen.getByTestId('call-ringing-self');
    expect(self.className).not.toMatch(/opacity/);
    expect(self.querySelector('video')?.className).toContain('object-cover');
    expect(screen.queryByText('AT')).toBeNull();
  });

  it('camera off (control): today\'s picture with the initials', () => {
    render(<CallStage model={ringing} call={callOf([])} preview={null} onOk={vi.fn()} />);
    expect(screen.queryByTestId('call-ringing-self')).toBeNull();
    expect(screen.getByText('AT')).toBeInTheDocument();
  });
});

describe('the way back to your own round', () => {
  const round = (status: ListeningRound['status']) => ({ id: 'r1', status, speakerId: 'ana', listenerId: 'me', partnerId: 'me', starterId: 'ana', speakerSlider: null, listenerSlider: null }) as unknown as ListeningRound;
  const listening = { checksByRound: new Map() } as unknown as ListeningGameState;
  // D69, D73: ownRoundReturnWord is gone; the way back is the ask pair's "back" slot, worded by roundStateWord.
  it('D73: the state word of a running round that needs your rating is "your rating is needed", not "your number"', () => {
    expect(roundStateWord(listening, round('active'), 'me')).toBe(LISTENING_GAME_UI.ratingNeeded);
    expect(roundStateWord(listening, round('active'), 'me')).toBe('your rating is needed');
  });
  it('D73: a waiting request says "waiting"', () => {
    expect(roundStateWord(listening, round('pending'), 'ana')).toBe(LISTENING_GAME_UI.roundBarWaiting);
  });
  it('D69: a hidden round is a way back in the ask\'s place, "Back to round · state", and presses to return', () => {
    const onReturn = vi.fn();
    render(<RoomAskPair slot={{ kind: 'back', state: 'your rating is needed', onReturn }} transcribe={null} onClarify={vi.fn()} />);
    const back = screen.getByTestId('call-round-return');
    expect(back).toHaveTextContent(`${LISTENING_GAME_UI.backToRound} · your rating is needed`);
    expect(screen.queryByTestId('call-request-to-listen')).toBeNull(); // never both slots
    fireEvent.click(back);
    expect(onReturn).toHaveBeenCalledTimes(1);
  });
  it('control: nothing hidden, no slot: neither button', () => {
    render(<RoomAskPair slot={null} transcribe={null} onClarify={vi.fn()} />);
    expect(screen.queryByTestId('call-round-return')).toBeNull();
    expect(screen.queryByTestId('call-request-to-listen')).toBeNull();
  });
});
