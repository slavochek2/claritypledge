/**
 * P1799 (founder 2026-12-10, UAT beside Google Meet): the call's controls as Meet's.
 * - "Transcribing" and "Recording" sit on the right, Recording after Transcribing, and shrink to icons 5 s after they last
 *   changed; the icons open "Call activity" with each label's Stop. A warning, the countdown or a note keeps them full.
 * - Clarify moved from the transcription label to the bottom bar: it takes Transcribe's slot while transcribing with
 *   Clarify offered; without Clarify the slot is as before.
 * - Speaking shows on the Mute button.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  capture: {} as Record<string, unknown>,
  clarifyOffered: true,
}));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => h.capture }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => h.clarifyOffered }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: vi.fn(), pending: false }) }));
vi.mock('@/app/components/session/capture-level-meter', () => ({ CaptureLevelMeter: () => <span data-testid="meter" /> }));
vi.mock('@/app/data/event-room-service', () => ({ tryRoomRoster: vi.fn().mockResolvedValue([]) }));

vi.mock('@/app/pages/chat/meeting/MeetingCallExtras', () => ({ MeetingCallTitle: () => <h2>Meeting</h2> }));
vi.mock('@/app/pages/chat/meeting/MeetingWaitingChip', () => ({ MeetingWaitingChip: () => null }));

import { MeetingTopRow } from '@/app/components/calls/MeetingTopRow';
import { CallActivityLabels } from '@/app/components/calls/CallActivityLabels';
import { CallControls, type TranscribeAction } from '@/app/components/calls/CallControls';
import { MuteIcon } from '@/app/components/calls/MuteIcon';
import { HOVER_CLOSE_MS, SHRINK_AFTER_MS } from '@/app/components/calls/use-shrink-after';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import type { RecordingSnapshot } from '@/lib/recording/recording-controller';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const LIVE = { recordingId: 'rec-1', startedBy: 'user-id-1234', starterName: 'Test Person', startedAt: '2026-12-09T10:00:00Z' };
const live: RecordingSnapshot = { live: LIVE, mine: { kind: 'recording', recordingId: 'rec-1' } };

function capturing(over: Record<string, unknown> = {}) {
  return {
    open: vi.fn(), stopping: false, phase: 'capturing', roomId: 'r1', conversationId: 'c1', manualPaused: false,
    inputSilent: false, micLost: false, micSwitched: false, tapDown: false, audioStuck: false, pausedForMute: false,
    subscribeLevel: () => () => undefined, reconnectMic: vi.fn(), endMyCapture: vi.fn(), barVisible: true,
    ...over,
  };
}

function rec(snapshot: RecordingSnapshot, over: Partial<CallRecording> = {}): CallRecording {
  return { snapshot, canRecord: true, onPhone: false, start: vi.fn().mockResolvedValue({ ok: true }), stop: vi.fn().mockResolvedValue(true), ...over };
}

function tr(on: boolean): TranscribeAction {
  return { on, starting: false, start: vi.fn(), stop: vi.fn() };
}

function labels(recording: CallRecording | undefined, barVisible = true) {
  return render(<CallActivityLabels recording={recording} transcribe={tr(true)} barVisible={barVisible} onOpenRoom={vi.fn()} onStopTranscribing={vi.fn()} />);
}

beforeEach(() => { h.capture = capturing(); h.clarifyOffered = true; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('Transcribing and Recording labels (as Meet)', () => {
  it('Recording sits after Transcribing, in full at first', () => {
    labels(rec(live));
    const t = screen.getByTestId('call-transcribe-pill');
    const r = screen.getByTestId('call-recording-pill');
    expect(t.compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
    expect(screen.queryByTestId('call-activity-toggle')).toBeNull();
  });

  it('shrinks to icons after 5 s; the icons open Call activity with each Stop, and Escape closes it', () => {
    vi.useFakeTimers();
    labels(rec(live));
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS - 1); });
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
    act(() => { vi.advanceTimersByTime(1); });
    const toggle = screen.getByTestId('call-activity-toggle');
    expect(screen.getByTestId('call-activity-icon-transcribing')).toBeInTheDocument();
    expect(screen.getByTestId('call-activity-icon-recording')).toBeInTheDocument();
    expect(screen.getByTestId('call-activity-list').className).toContain('hidden');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByTestId('call-activity-list');
    expect(list.className).not.toContain('hidden');
    expect(list).toHaveTextContent('Call activity');
    expect(screen.getByTestId('call-transcribe-stop')).toBeInTheDocument();
    expect(screen.getByTestId('call-recording-stop')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('call-activity-list').className).toContain('hidden');
  });

  it('a Stop question opened in the list survives a press inside it and the list stays mounted', () => {
    vi.useFakeTimers();
    labels(rec(live));
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    fireEvent.click(screen.getByTestId('call-activity-toggle'));
    fireEvent.click(screen.getByTestId('call-recording-stop'));
    const dialog = screen.getByTestId('record-stop-dialog');
    fireEvent.pointerDown(dialog);
    expect(screen.getByTestId('record-stop-dialog')).toBeInTheDocument();
  });

  it('a new state shows them in full again for another 5 s', () => {
    vi.useFakeTimers();
    const r = rec(live);
    const view = labels(r, false);
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'true');
    view.rerender(<CallActivityLabels recording={r} transcribe={tr(true)} barVisible onOpenRoom={vi.fn()} onStopTranscribing={vi.fn()} />);
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
  });

  it('a transcription warning keeps them full', () => {
    vi.useFakeTimers();
    h.capture = capturing({ micLost: true });
    labels(rec(live));
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS * 3); });
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
    expect(screen.getByTestId('call-transcribe-reconnect')).toBeInTheDocument();
  });

  it('the countdown and a "Not recorded on this device" note keep them full', () => {
    vi.useFakeTimers();
    const counting = rec({ live: LIVE, mine: { kind: 'countdown', recordingId: 'rec-1', endsAt: Date.now() + 3000 } });
    const first = labels(counting, false);
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS * 3); });
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
    first.unmount();
    labels(rec({ live: LIVE, mine: { kind: 'cannot', recordingId: 'rec-1', reason: 'too_many_devices' } }), false);
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS * 3); });
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
    expect(screen.getByTestId('call-recording-note')).toHaveTextContent('Not recorded on this device');
  });

  it('draws nothing when neither label is on show', () => {
    const { container } = labels(rec({ live: null, mine: { kind: 'off' } }), false);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Call activity: review r1', () => {
  it('a note on labels that had already shrunk shows them in full, and when it ends they stay full another 5 s', () => {
    vi.useFakeTimers();
    const view = labels(rec(live), false);
    const again = (mayNotSurvive: boolean) => view.rerender(
      <CallActivityLabels recording={rec(live, { mayNotSurvive })} transcribe={tr(true)} barVisible={false} onOpenRoom={vi.fn()} onStopTranscribing={vi.fn()} />,
    );
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'true');
    again(true);
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS * 2); });
    again(false);
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS - 1); });
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'true');
  });

  it('an open list closes when the labels grow again, so the next shrink does not open it by itself', () => {
    vi.useFakeTimers();
    const r = rec(live);
    const view = labels(r, false);
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    fireEvent.click(screen.getByTestId('call-activity-toggle'));
    expect(screen.getByTestId('call-activity-list').className).not.toContain('hidden');
    view.rerender(<CallActivityLabels recording={r} transcribe={tr(true)} barVisible onOpenRoom={vi.fn()} onStopTranscribing={vi.fn()} />);
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'false');
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    expect(screen.getByTestId('call-activity')).toHaveAttribute('data-shrunk', 'true');
    expect(screen.getByTestId('call-activity-list').className).toContain('hidden');
  });

  it('with a mouse, hovering opens the list and leaving closes it after a moment (crossing the gap does not); pressing while hovered keeps it open', () => {
    vi.useFakeTimers();
    labels(rec(live), false);
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    const root = screen.getByTestId('call-activity');
    const list = () => screen.getByTestId('call-activity-list').className;
    fireEvent.pointerEnter(root, { pointerType: 'mouse' });
    expect(list()).not.toContain('hidden');
    fireEvent.pointerLeave(root, { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(HOVER_CLOSE_MS - 1); });
    expect(list()).not.toContain('hidden');
    fireEvent.pointerEnter(root, { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(HOVER_CLOSE_MS * 2); });
    expect(list()).not.toContain('hidden');
    fireEvent.pointerLeave(root, { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(HOVER_CLOSE_MS); });
    expect(list()).toContain('hidden');
    fireEvent.pointerEnter(root, { pointerType: 'mouse' });
    fireEvent.click(screen.getByTestId('call-activity-toggle'));
    fireEvent.pointerLeave(root, { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(HOVER_CLOSE_MS * 2); });
    expect(list()).not.toContain('hidden');
  });

  it('leaving the hovered list for its Stop question does not close the list behind the question', () => {
    vi.useFakeTimers();
    labels(rec(live), false);
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    const root = screen.getByTestId('call-activity');
    fireEvent.pointerEnter(root, { pointerType: 'mouse' });
    fireEvent.click(screen.getByTestId('call-recording-stop'));
    expect(screen.getByTestId('record-stop-dialog')).toBeInTheDocument();
    fireEvent.pointerLeave(root, { pointerType: 'mouse' });
    act(() => { vi.advanceTimersByTime(HOVER_CLOSE_MS * 2); });
    expect(screen.getByTestId('call-activity-list').className).not.toContain('hidden');
  });

  it('Escape inside the open list closes it and gives focus back to the icons', () => {
    vi.useFakeTimers();
    labels(rec(live), false);
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    fireEvent.click(screen.getByTestId('call-activity-toggle'));
    screen.getByTestId('call-recording-stop').focus();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('call-activity-list').className).toContain('hidden');
    expect(screen.getByTestId('call-activity-toggle')).toHaveFocus();
  });

  it('a touch does not open the list by hovering', () => {
    vi.useFakeTimers();
    labels(rec(live), false);
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    fireEvent.pointerEnter(screen.getByTestId('call-activity'), { pointerType: 'touch' });
    expect(screen.getByTestId('call-activity-list').className).toContain('hidden');
  });
});

describe('Clarify on the bottom bar', () => {
  const bar = (on: boolean) => render(
    <CallControls
      model={{ mode: 'connected', direct: true } as never}
      ctx={fakeCtx({ call: fakeCall({ status: 'in-call' }) })}
      chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()}
      transcribe={tr(on)}
    />,
  );

  it('while transcribing with Clarify offered, Clarify takes Transcribe\'s place, blue', () => {
    bar(true);
    const clarify = screen.getByTestId('call-clarify');
    expect(clarify).toHaveAccessibleName('Clarify');
    expect(clarify.className).toContain('bg-blue-600');
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
  });

  it('with Clarify not offered, the slot is as before (Stop transcribing)', () => {
    h.clarifyOffered = false;
    bar(true);
    expect(screen.queryByTestId('call-clarify')).toBeNull();
    expect(screen.getByTestId('call-transcribe')).toHaveAccessibleName('Stop transcribing');
  });

  it('while not transcribing, the bar has Transcribe and no Clarify', () => {
    bar(false);
    expect(screen.queryByTestId('call-clarify')).toBeNull();
    expect(screen.getByTestId('call-transcribe')).toBeInTheDocument();
  });

  it('the bar has no Record button (Record is in the ⋮ menu)', () => {
    bar(false);
    expect(screen.queryByTestId('call-record')).toBeNull();
  });
});

describe('Speaking on the Mute button', () => {
  it('moving dots while speaking unmuted, none when quiet or muted', () => {
    const view = render(<MuteIcon muted={false} speaking className="h-5 w-5" />);
    expect(screen.getByTestId('call-mute-speaking')).toBeInTheDocument();
    view.rerender(<MuteIcon muted={false} speaking={false} className="h-5 w-5" />);
    expect(screen.queryByTestId('call-mute-speaking')).toBeNull();
    view.rerender(<MuteIcon muted speaking className="h-5 w-5" />);
    expect(screen.queryByTestId('call-mute-speaking')).toBeNull();
  });

  it('the bar shows the dots when the local tile speaks', () => {
    const tiles = [{ identity: 'me', name: 'Me', isLocal: true, isSpeaking: true, micMuted: false, video: null }];
    render(
      <CallControls
        model={{ mode: 'connected', direct: true } as never}
        ctx={fakeCtx({ call: fakeCall({ status: 'in-call', tiles, muted: false }) })}
        chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()}
        transcribe={null}
      />,
    );
    expect(screen.getByTestId('call-mute-speaking')).toBeInTheDocument();
  });
});

describe("A meeting call's one-row top bar (P1825) with a recording", () => {
  const row = (recording: CallRecording | undefined, barVisible: boolean) => render(
    <MeetingTopRow topHeader="" model={{ mode: 'group', conversationId: 'c1', name: 'Meeting', status: '1:00' } as never} barVisible={barVisible}
      tr={{ transcribe: tr(false), otherName: null } as never} minimise={vi.fn()} people={null} recording={recording!} hideName={false} />,
  );
  it('says the call is recorded, with Stop, though nothing is transcribed', () => {
    row(rec(live), false);
    expect(screen.getByTestId('call-recording-pill')).toBeInTheDocument();
    expect(screen.getByTestId('call-recording-stop')).toBeInTheDocument();
    expect(screen.queryByTestId('call-transcribe-pill')).toBeNull();
  });
  it('keeps the bar one row when there is nothing to say', () => {
    row(undefined, false);
    expect(screen.queryByTestId('call-activity')).toBeNull();
    expect(screen.getByTestId('call-meeting-top-row').children).toHaveLength(3); // the buttons, the title, the people
  });
});
