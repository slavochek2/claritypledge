/**
 * P1857 round 7, D103 (founder, on a phone: "Live text stalled" over the other person's picture, "should it be up there?"): on a
 * phone the transcription's status is a small mark in the top bar right beside the time, never a label over the pictures, a
 * warning included; the warning colours the mark and is read out, and pressing the mark opens Stop and Open room. A desktop
 * keeps P1799's labels.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ capture: {} as Record<string, unknown> }));

vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => h.capture }));
vi.mock('@/app/components/session/capture-level-meter', () => ({ CaptureLevelMeter: () => <span data-testid="meter" /> }));
vi.mock('@/app/pages/chat/meeting/MeetingCallExtras', () => ({ MeetingDetailsButton: () => null }));
vi.mock('@/app/pages/chat/meeting/MeetingWaitingChip', () => ({ MeetingWaitingChip: () => null }));

import { CallActivityLabels } from '@/app/components/calls/CallActivityLabels';
import { RoomTopBar } from '@/app/components/calls/room/RoomTopBar';
import type { TranscribeAction } from '@/app/components/calls/CallControls';
import type { CallRecording } from '@/app/contexts/use-call-recording';

function capturing(over: Record<string, unknown> = {}) {
  return {
    open: vi.fn(), stopping: false, phase: 'capturing', roomId: 'r1', conversationId: 'c1', manualPaused: false,
    inputSilent: false, micLost: false, micSwitched: false, tapDown: false, audioStuck: false, pausedForMute: false,
    subscribeLevel: () => () => undefined, reconnectMic: vi.fn(), endMyCapture: vi.fn(), barVisible: true,
    ...over,
  };
}
const othersRecording = () => ({
  snapshot: { live: { recordingId: 'rec-1', startedBy: 'user-id-1234', starterName: 'Test Person', startedAt: '2026-12-09T10:00:00Z' }, mine: { kind: 'cannot', recordingId: 'rec-1', reason: 'phone' } },
  canRecord: false, onPhone: true, start: vi.fn(), stop: vi.fn(),
}) as unknown as CallRecording;
const tr = (): TranscribeAction => ({ on: true, starting: false, start: vi.fn(), askStart: vi.fn(), tryAgain: vi.fn(), stop: vi.fn() });
const labels = (markOnly: boolean) =>
  render(<CallActivityLabels recording={undefined} transcribe={tr()} barVisible onOpenRoom={vi.fn()} onStopTranscribing={vi.fn()} below={markOnly ? 'bar' : undefined} markOnly={markOnly} />);

beforeEach(() => { h.capture = capturing(); });
afterEach(cleanup);

describe('P1857 round 7, D103: the transcription on a phone is a mark beside the time', () => {
  it('"Live text stalled" is the coloured mark, read out, never a label over the pictures', () => {
    h.capture = capturing({ phase: 'stalled' });
    labels(true);
    expect(screen.queryByTestId('call-activity-labels')).toBeNull();
    const mark = screen.getByTestId('call-activity-toggle');
    expect(mark).toHaveAttribute('data-warn', 'true');
    expect(mark).toHaveAccessibleName(/Live text stalled/);
    expect(screen.getByTestId('call-activity-said')).toHaveAttribute('role', 'status');
    expect(screen.getByTestId('call-activity-said')).toHaveTextContent(/Live text has stalled/);
  });

  it('pressing the mark opens Stop and Open room', () => {
    labels(true);
    const mark = screen.getByTestId('call-activity-toggle');
    expect(mark).not.toHaveAttribute('data-warn');
    fireEvent.click(mark);
    const list = screen.getByTestId('call-activity-list');
    expect(within(list).getByTestId('call-transcribe-stop')).toBeInTheDocument();
    expect(within(list).getByTestId('call-transcribe-open-room')).toBeInTheDocument();
  });

  // Round 7's walk: a mouse that arrives and presses at once (the hover's opening not drawn yet when the press is handled)
  // closed the list it had just opened, so pressing the mark showed nothing.
  it('a mouse that enters and presses in the same moment opens the list', () => {
    labels(true);
    const mark = screen.getByTestId('call-activity-toggle');
    act(() => {
      fireEvent.pointerEnter(screen.getByTestId('call-activity'), { pointerType: 'mouse' });
      fireEvent.click(mark);
    });
    expect(mark).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(mark); // a second press closes it
    expect(mark).toHaveAttribute('aria-expanded', 'false');
  });

  // Round 7 review: someone else records, and a phone says "not recorded on a phone" for the whole recording. Only the recording
  // takes the full words; the transcription stays the mark, with its buttons in the mark's list.
  it('a recording\'s note on a phone: the recording in full, the transcription still the mark', () => {
    const recording = {
      snapshot: { live: { recordingId: 'rec-1', startedBy: 'user-id-1234', starterName: 'Test Person', startedAt: '2026-12-09T10:00:00Z' }, mine: { kind: 'cannot', recordingId: 'rec-1', reason: 'phone' } },
      canRecord: false, onPhone: true, start: vi.fn(), stop: vi.fn(),
    } as unknown as CallRecording;
    render(<CallActivityLabels recording={recording} transcribe={tr()} barVisible onOpenRoom={vi.fn()} onStopTranscribing={vi.fn()} below="bar" markOnly />);
    const full = screen.getByTestId('call-activity-labels');
    expect(within(full).queryByTestId('call-transcribe-stop')).toBeNull();
    expect(within(full).queryByTestId('call-transcribe-open-room')).toBeNull();
    expect(full.textContent).toMatch(/record/i);
    const mark = screen.getByTestId('call-activity-toggle');
    fireEvent.click(mark);
    const list = screen.getByTestId('call-activity-list');
    expect(within(list).getByTestId('call-transcribe-stop')).toBeInTheDocument();
    // review rounds 8 and 9: the open list starts under the note (78px: the note's 26px plus its 44px and a gap) instead of covering
    // it, and the note is the same element, so its Stop and an open question about stopping stay where they are
    expect(list.className).toContain('top-[calc(78px+');
    expect(list.className).not.toContain('top-full');
    expect(within(list).queryByTestId('call-recording-pill')).toBeNull();
    expect(screen.getByTestId('call-activity-labels')).toBe(full);
    expect(within(full).getByTestId('call-recording-pill')).toBeInTheDocument();
  });

  it('review round 10: under the Join line the open list starts under the note there (130px)', () => {
    render(<CallActivityLabels recording={othersRecording()} transcribe={tr()} barVisible onOpenRoom={vi.fn()} onStopTranscribing={vi.fn()} below="join-line" markOnly />);
    fireEvent.click(screen.getByTestId('call-activity-toggle'));
    expect(screen.getByTestId('call-activity-list').className).toContain('top-[calc(130px+');
  });

  it('review round 10: the stop question stays open when the recording note moves (the transcription stops meanwhile)', () => {
    const recording = othersRecording();
    const props = { recording, transcribe: tr(), onOpenRoom: vi.fn(), onStopTranscribing: vi.fn(), below: 'bar' as const, markOnly: true };
    const view = render(<CallActivityLabels {...props} barVisible />);
    fireEvent.click(screen.getByTestId('call-recording-stop'));
    expect(screen.getByTestId('record-stop-dialog')).toBeInTheDocument();
    view.rerender(<CallActivityLabels {...props} barVisible={false} />);
    expect(screen.getByTestId('record-stop-dialog')).toBeInTheDocument();
  });

  it('review round 11: the stop question keeps its tick when the note moves (the window widens to a desktop, the transcription running)', () => {
    const recording = othersRecording();
    const props = { recording, transcribe: tr(), onOpenRoom: vi.fn(), onStopTranscribing: vi.fn(), below: 'bar' as const, barVisible: true };
    const view = render(<CallActivityLabels {...props} markOnly />);
    fireEvent.click(screen.getByTestId('call-recording-stop'));
    fireEvent.click(screen.getByTestId('record-also-stop-transcribing'));
    expect(screen.getByTestId('record-also-stop-transcribing')).toHaveAttribute('data-state', 'checked');
    view.rerender(<CallActivityLabels {...props} markOnly={false} />);
    expect(screen.getAllByTestId('record-stop-dialog')).toHaveLength(1);
    expect(screen.getByTestId('record-also-stop-transcribing')).toHaveAttribute('data-state', 'checked');
  });

  it('a desktop keeps the full label while a warning lasts (P1799)', () => {
    h.capture = capturing({ phase: 'stalled' });
    labels(false);
    expect(screen.getByTestId('call-activity-labels')).toBeInTheDocument();
    expect(screen.queryByTestId('call-activity-toggle')).toBeNull();
  });

  it('in the phone\'s top bar the mark comes right after the people and the time', async () => {
    const { fakeCall, fakeCtx } = await import('./helpers/p1711-call-fakes');
    const ctx = fakeCtx({ call: fakeCall({ status: 'in-call' }) });
    render(
      <RoomTopBar model={{ mode: 'group', conversationId: 'c1', name: 'Room', status: '04:12', direct: false, message: null } as never} header="pt-2"
        tr={{ transcribe: tr(), otherName: null, onAction: vi.fn() } as never} barVisible minimise={vi.fn()}
        people={{ list: [], open: false, toggle: vi.fn() } as never} tiles={ctx.call.tiles} recording={undefined as never} isDesktop={false} inCall />,
    );
    expect(screen.getByTestId('call-people').nextElementSibling).toBe(screen.getByTestId('call-activity'));
  });
});
