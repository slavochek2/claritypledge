/**
 * P1780: the call stage while someone shares. One test per branch the stage can render (tests.md: UI Conditional
 * Branch Coverage): no share, the sharer, a viewer on a wide screen, a viewer on a phone, a phone viewer during a round,
 * and a wide-screen viewer during a round.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CallStage } from '@/app/components/calls/CallStage';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import type { CallShare, CallTile, UseCall } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';

const phone = vi.hoisted(() => ({ value: false }));
vi.mock('@/app/components/calls/call-share-layout', () => ({ useSharePhoneLayout: () => phone.value }));

const tile = (identity: string, name: string, isLocal = false): CallTile => ({ identity, name, isLocal, isSpeaking: false, micMuted: false, video: null });
const TILES = [tile('me', 'Me', true), tile('u2', 'Ana'), tile('u3', 'Bo'), tile('u4', 'Cy'), tile('u5', 'Di'), tile('u6', 'Ed')];

function call(share: CallShare | null, over: Partial<UseCall> = {}): UseCall {
  return { tiles: TILES, share, sharing: !!share?.isLocal, sharePending: false, shareRefused: false, canShare: true, toggleShare: vi.fn(), status: 'in-call', ...over } as unknown as UseCall;
}
const model = { mode: 'group', name: 'Group', conversationId: 'c1' } as unknown as ScreenModel;
const remoteShare: CallShare = { identity: 'u2', name: 'Ana', isLocal: false, video: null };
const round = { enabled: true, activeRound: { id: 'r1' }, optedInIds: new Set<string>() } as unknown as ListeningGameState;

afterEach(() => { cleanup(); phone.value = false; });

describe('P1780 call stage with a share', () => {
  it('no share: the stage is today\'s, with no share parts', () => {
    render(<CallStage model={model} call={call(null)} preview={null} onOk={vi.fn()} />);
    expect(screen.getByTestId('call-stage-viewport')).toBeTruthy();
    for (const id of ['call-share', 'call-share-stage', 'call-sharer-notice', 'call-share-line']) expect(screen.queryByTestId(id)).toBeNull();
  });

  it('the sharer keeps today\'s stage plus a notice with Stop, never their own screen', () => {
    const c = call({ identity: 'me', name: 'Me', isLocal: true, video: null });
    render(<CallStage model={model} call={c} preview={null} onOk={vi.fn()} />);
    expect(screen.getByTestId('call-stage-viewport')).toBeTruthy();
    expect(screen.queryByTestId('call-share')).toBeNull();
    fireEvent.click(within(screen.getByTestId('call-sharer-notice')).getByRole('button', { name: 'Stop sharing' }));
    expect(c.toggleShare).toHaveBeenCalled();
  });

  it('a viewer on a wide screen: the share, and a paged strip of people beside it (4 a page)', () => {
    render(<CallStage model={model} call={call(remoteShare)} preview={null} onOk={vi.fn()} />);
    expect(screen.getByTestId('call-share-stage').className).toContain('flex-row');
    expect(screen.getByLabelText('Ana is sharing their screen')).toBeTruthy();
    const strip = screen.getByTestId('call-share-strip');
    expect(within(strip).getAllByText(/Me|Ana|Bo|Cy|Di|Ed/).length).toBeGreaterThanOrEqual(4);
    expect(within(strip).getByText('1/2')).toBeTruthy();
    fireEvent.click(within(strip).getByRole('button', { name: 'Next people' }));
    expect(within(strip).getByText('2/2')).toBeTruthy();
    expect(screen.getByTestId('call-share')).toBeTruthy(); // paging the strip leaves the share in place
  });

  it('a viewer on a phone: the strip above the share, 3 a page; Open shows it full screen and Back returns', () => {
    phone.value = true;
    render(<CallStage model={model} call={call(remoteShare)} preview={null} onOk={vi.fn()} />);
    const stage = screen.getByTestId('call-share-stage');
    expect(stage.className).toContain('flex-col');
    expect(stage.firstElementChild?.getAttribute('data-testid')).toBe('call-share-strip');
    expect(within(screen.getByTestId('call-share-strip')).getByText('1/2')).toBeTruthy();
    const open = screen.getByTestId('call-share-open');
    open.focus();
    fireEvent.click(open);
    expect(screen.getByTestId('call-share-fullscreen')).toBeTruthy();
    // Focus: on Back, kept there on Tab, returned to Open on close (review r4).
    expect(document.activeElement).toBe(screen.getByTestId('call-share-back'));
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByTestId('call-share-back'));
    fireEvent.click(screen.getByTestId('call-share-back'));
    expect(screen.queryByTestId('call-share-fullscreen')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('call-share-open'));
  });

  it('a phone viewer during a round keeps the round stage and gets one line that opens the share', () => {
    phone.value = true;
    render(<CallStage model={model} call={call(remoteShare)} preview={null} onOk={vi.fn()} listening={round} pinnedParticipantIds={['u3', 'u4']} />);
    expect(screen.getByTestId('call-stage-viewport')).toBeTruthy();
    expect(screen.queryByTestId('call-share-stage')).toBeNull();
    const line = screen.getByTestId('call-share-line');
    expect(line.textContent).toContain('Ana is sharing their screen');
    expect(line.parentElement?.className).toContain('absolute'); // out of the layout: the number and Submit do not move
    fireEvent.click(line);
    expect(screen.getByTestId('call-share-fullscreen')).toBeTruthy();
  });

  it('a share starting and stopping keeps the stage mounted: the grid is not rebuilt (review r7)', () => {
    const own = { identity: 'me', name: 'Me', isLocal: true, video: null };
    const { rerender } = render(<CallStage model={model} call={call(null)} preview={null} onOk={vi.fn()} />);
    const before = screen.getByTestId('call-stage-viewport');
    rerender(<CallStage model={model} call={call(own)} preview={null} onOk={vi.fn()} />);
    expect(screen.getByTestId('call-stage-viewport')).toBe(before);
    rerender(<CallStage model={model} call={call(null)} preview={null} onOk={vi.fn()} />);
    expect(screen.getByTestId('call-stage-viewport')).toBe(before);
    phone.value = true;
    rerender(<CallStage model={model} call={call(remoteShare)} preview={null} onOk={vi.fn()} listening={round} pinnedParticipantIds={['u3', 'u4']} />);
    const during = screen.getByTestId('call-stage-viewport');
    rerender(<CallStage model={model} call={call(null)} preview={null} onOk={vi.fn()} listening={round} pinnedParticipantIds={['u3', 'u4']} />);
    expect(screen.getByTestId('call-stage-viewport')).toBe(during);
  });

  it('a wide-screen viewer during a round: the share beside the two players, stacked', () => {
    render(<CallStage model={model} call={call(remoteShare)} preview={null} onOk={vi.fn()} listening={round} pinnedParticipantIds={['u3', 'u4']} />);
    const side = screen.getByTestId('call-share-round-side');
    expect(within(side).getAllByTestId('meeting-pinned-tile')).toHaveLength(2);
    expect(screen.queryByTestId('call-share-strip')).toBeNull(); // others wait until the round ends
    expect(screen.getByTestId('call-share')).toBeTruthy();
  });

  it('P1857 D86: beside a share too, the two role cards have one width and one height', () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(380);
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(214);
    const active = { id: 'r1', speakerId: 'u3', partnerId: 'u4', listenerId: 'u4', starterId: 'u3', status: 'active' };
    const game = { enabled: true, rosterLoaded: true, activeRound: active, openRound: active, ringingUserId: null, optedInIds: new Set(['u3', 'u4']) } as unknown as ListeningGameState;
    render(<CallStage model={model} call={call(remoteShare)} preview={null} onOk={vi.fn()} listening={game} pinnedParticipantIds={['u3', 'u4']} />);
    const [a, b] = ['speaker', 'listener'].map((r) => within(screen.getByTestId('call-share-round-side')).getByTestId(`role-card-${r}`).style);
    expect(a!.width).not.toBe('');
    expect([a!.width, a!.height, a!.fontSize]).toEqual([b!.width, b!.height, b!.fontSize]);
    vi.restoreAllMocks();
  });
});
