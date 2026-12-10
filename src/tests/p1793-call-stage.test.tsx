/**
 * P1793: the person who stays in a one-on-one sees the line that the other left or dropped, on both stages a one-on-one
 * can use: the meeting room stage (the Listening Game on, P1776 D4) and the portrait stage (the game off). One test per
 * branch, plus the control that a stage with no line shows none.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CallStage } from '@/app/components/calls/CallStage';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import type { CallTile, UseCall } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';

vi.mock('@/app/components/calls/call-share-layout', () => ({ useSharePhoneLayout: () => false }));

const me: CallTile = { identity: 'me', name: 'Me', isLocal: true, isSpeaking: false, micMuted: false, video: null };
const alone = { tiles: [me], share: null, sharing: false, sharePending: false, shareRefused: false, canShare: true, toggleShare: vi.fn(), status: 'in-call' } as unknown as UseCall;
const game = { enabled: true, activeRound: null, optedInIds: new Set<string>() } as unknown as ListeningGameState;
const directModel = (message: string | null) =>
  ({ mode: 'direct', direct: true, name: 'Ana', conversationId: 'c1', status: '0:42', message }) as unknown as ScreenModel;

afterEach(cleanup);

describe('P1793 the stayer\'s line on the call stage', () => {
  it('the game on (meeting room stage): the dropped line shows over the stage', () => {
    render(<CallStage model={directModel(CALL_SCREEN_COPY.otherDropped('Ana'))} call={alone} preview={null} onOk={vi.fn()} listening={game} />);
    expect(screen.getByTestId('call-stage-viewport')).toBeTruthy();
    expect(screen.getByTestId('call-screen-message').textContent).toBe("Ana's connection dropped. Waiting for them to reconnect…");
  });

  it('the game off (portrait stage): the left line shows under the picture', () => {
    render(<CallStage model={directModel(CALL_SCREEN_COPY.otherLeft('Ana'))} call={alone} preview={null} onOk={vi.fn()} />);
    expect(screen.getByTestId('call-screen-message').textContent).toBe("Ana left the call. You're the only one here.");
  });

  it('control: no line in the model, none on either stage', () => {
    render(<CallStage model={directModel(null)} call={alone} preview={null} onOk={vi.fn()} listening={game} />);
    expect(screen.queryByTestId('call-screen-message')).toBeNull();
    cleanup();
    render(<CallStage model={directModel(null)} call={alone} preview={null} onOk={vi.fn()} />);
    expect(screen.queryByTestId('call-screen-message')).toBeNull();
  });
});
