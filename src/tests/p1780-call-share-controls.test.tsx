/**
 * P1780 review round 1: the share button's branches, the refusal notice, and a share the server ended.
 * One assertion per rendered branch (tests.md: UI Conditional Branch Coverage).
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Track } from 'livekit-client';
import { CallControls } from '@/app/components/calls/CallControls';
import { CallNotices } from '@/app/components/calls/CallNotices';
import { CallMoreSheet } from '@/app/components/calls/room/CallMoreSheet';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { shareOf } from '@/lib/calls/call-share';
import { emptySession, type CallRoom } from '@/lib/calls/call-config';
import type { UseCall } from '@/lib/calls/use-call';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

afterEach(cleanup);

function bar(over: Partial<UseCall>, isDesktop = true) {
  const call = fakeCall({ status: 'in-call', share: null, sharing: false, sharePending: false, shareRefused: false, canShare: false, toggleShare: vi.fn(), ...over } as Partial<UseCall>);
  render(
    <CallControls model={{ mode: 'connected', direct: false } as never} ctx={fakeCtx({ call })}
      chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()} isDesktop={isDesktop} moreOpen={false} onMore={vi.fn()} />,
  );
  return call;
}

// P1857 D17: Share screen stands in the desktop's tray; on a phone it is a row in More.
describe('P1780 share button', () => {
  it('no right to share (a phone, or a call too large): no button', () => {
    bar({ canShare: false });
    expect(screen.queryByTestId('chat-call-share')).toBeNull();
  });

  it('a phone has no share button in its bottom row (it is a row in More)', () => {
    bar({ canShare: true }, false);
    expect(screen.queryByTestId('chat-call-share')).toBeNull();
  });

  it('may share: Share screen, which starts', () => {
    const call = bar({ canShare: true });
    const b = screen.getByTestId('chat-call-share');
    expect(b.getAttribute('aria-label')).toBe(ROOM_CALL_COPY.shareScreen);
    fireEvent.click(b);
    expect(call.toggleShare).toHaveBeenCalled();
  });

  it('starting: Starting...', () => {
    bar({ canShare: true, sharePending: true });
    expect(screen.getByTestId('chat-call-share').getAttribute('aria-label')).toBe(ROOM_CALL_COPY.shareStarting);
  });

  it('sharing: Stop sharing, even after the right to share was taken away', () => {
    bar({ canShare: false, sharing: true });
    expect(screen.getByTestId('chat-call-share').getAttribute('aria-label')).toBe(ROOM_CALL_COPY.stopSharing);
  });
});

describe('P1780 share row in More on a phone', () => {
  const more = (over: Partial<UseCall>) => {
    const call = fakeCall({ status: 'in-call', share: null, sharing: false, sharePending: false, shareRefused: false, canShare: true, toggleShare: vi.fn(), ...over } as Partial<UseCall>);
    const sheets = { open: 'more' as const, show: vi.fn(), close: vi.fn(), hide: vi.fn() };
    render(
      <CallMoreSheet ctx={fakeCtx({ call })} transcribe={null} listening={{ enabled: false } as never} userId="u1" authorNames={{}} isDesktop={false} sheets={sheets} onRecord={vi.fn()} onOpenRound={vi.fn()} />,
    );
    return { call, sheets };
  };
  it('may share: the row says Share screen, and pressing it starts the share and closes More', () => {
    const { call, sheets } = more({});
    const row = screen.getByTestId('more-share');
    expect(row.textContent).toContain(ROOM_CALL_COPY.shareScreen);
    fireEvent.click(row);
    expect(call.toggleShare).toHaveBeenCalled();
    expect(sheets.close).toHaveBeenCalled();
  });
  it('sharing: the row says Stop sharing', () => {
    more({ sharing: true });
    expect(screen.getByTestId('more-share').textContent).toContain(ROOM_CALL_COPY.stopSharing);
  });
  it('no right to share: no row', () => {
    more({ canShare: false });
    expect(screen.queryByTestId('more-share')).toBeNull();
  });
});

describe('P1780 refusal notice', () => {
  it('shows alongside a camera error, never hidden by it', () => {
    render(<CallNotices call={fakeCall({ cameraError: true, shareRefused: true } as Partial<UseCall>)} />);
    expect(screen.getByTestId('call-share-refused').textContent).toBe(ROOM_CALL_COPY.shareRefused);
    expect(screen.getByText(ROOM_CALL_COPY.cameraError)).toBeTruthy();
  });
});

describe('P1780 a share the server ended (muted)', () => {
  it('this page is told to stop its own capture; nothing is shown', () => {
    const pub = { source: Track.Source.ScreenShare, isMuted: true, trackSid: 'TR_me', track: null };
    const me = { identity: 'me', name: 'Me', getTrackPublication: () => pub, getTrackPublications: () => [pub] };
    const room = { localParticipant: me, remoteParticipants: new Map() } as unknown as CallRoom;
    expect(shareOf(room, emptySession())).toEqual({ share: null, sharing: true, stopLocal: true });
  });
});
