/**
 * P1799: what a person sees of studio recording: the ⋮ menu's Record, the Record panel and its two questions (founder
 * 2026-12-10, as Meet), the call pill, the exit
 * notice, and the call line's recordings.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const h = vi.hoisted(() => ({
  list: vi.fn(),
  sign: vi.fn(),
  del: vi.fn(),
  stopper: vi.fn(),
}));
vi.mock('@/app/data/call-recordings', () => ({
  listCallRecordings: (...a: unknown[]) => h.list(...a),
  signRecordingDownload: (...a: unknown[]) => h.sign(...a),
  deleteRecording: (...a: unknown[]) => h.del(...a),
}));
vi.mock('@/lib/visible-poll', () => ({ startVisiblePoll: () => h.stopper }));

import { useState } from 'react';
import { CallRecordingPill } from '@/app/components/calls/CallRecordingControls';
import { CallMoreMenu } from '@/app/components/calls/CallMoreMenu';
import { CallRecordPanel } from '@/app/components/calls/CallRecordPanel';
import { CallRecordingLayer } from '@/app/components/calls/CallRecordingLayer';
import { RecordingUploadNotice } from '@/app/components/calls/RecordingUploadNotice';
import { CallLineRecordings } from '@/app/pages/chat/call/CallLineRecordings';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import type { TranscribeAction } from '@/app/components/calls/CallControls';
import type { RecordingSnapshot } from '@/lib/recording/recording-controller';

const LIVE = { recordingId: 'rec-1', startedBy: 'user-id-1234', starterName: 'Test Person', startedAt: '2026-12-09T10:00:00Z' };

function fakeRecording(over: Partial<CallRecording> & { snapshot?: RecordingSnapshot } = {}): CallRecording {
  return {
    snapshot: { live: null, mine: { kind: 'off' } },
    canRecord: true,
    onPhone: false,
    start: vi.fn().mockResolvedValue({ ok: true }),
    stop: vi.fn().mockResolvedValue(true),
    ...over,
  };
}

function fakeTranscribe(on = false): TranscribeAction {
  return { on, starting: false, start: vi.fn(), stop: vi.fn() };
}

const liveSnapshot: RecordingSnapshot = { live: LIVE, mine: { kind: 'recording', recordingId: 'rec-1' } };

/** The call screen's wiring, cut down: ⋮ opens its menu, Record opens the panel (founder 2026-12-10, as Meet). */
function RecordFlow({ rec, tr }: { rec: CallRecording; tr: TranscribeAction | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <CallMoreMenu recording={rec} onRecord={() => setOpen(true)} />
      {open && <CallRecordPanel recording={rec} transcribe={tr} onClose={() => setOpen(false)} asDialog={false} />}
    </>
  );
}

async function openPanel(rec: CallRecording, tr: TranscribeAction | null) {
  const user = userEvent.setup();
  render(<RecordFlow rec={rec} tr={tr} />);
  await user.click(screen.getByRole('button', { name: 'More options' }));
  await user.click(await screen.findByRole('menuitem', { name: rec.snapshot.live ? 'Recording' : 'Record' }));
  expect(await screen.findByTestId('record-panel')).toBeInTheDocument();
  return user;
}

async function openReady(rec: CallRecording, tr: TranscribeAction | null) {
  const user = await openPanel(rec, tr);
  await user.click(screen.getByRole('button', { name: 'Start recording' }));
  expect(await screen.findByText('Make sure everyone is ready')).toBeInTheDocument();
  return user;
}

describe('Record (⋮ menu and Record panel): starting', () => {
  it('draws no ⋮ when this device cannot record and is not a phone', () => {
    const { container } = render(<RecordFlow rec={fakeRecording({ canRecord: false })} tr={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('(2026-12-10) the bar has no Record button: Record is in the ⋮ menu', () => {
    render(<RecordFlow rec={fakeRecording()} tr={null} />);
    expect(screen.queryByRole('button', { name: 'Record' })).toBeNull();
    expect(screen.getByRole('button', { name: 'More options' })).toBeInTheDocument();
  });

  it('(Part 1, review r2) on a phone, Record says recording is not available there, and never starts', async () => {
    const user = userEvent.setup();
    const rec = fakeRecording({ canRecord: false, onPhone: true });
    render(<RecordFlow rec={rec} tr={null} />);
    await user.click(screen.getByRole('button', { name: 'More options' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Record' }));
    const dialog = await screen.findByTestId('record-unavailable');
    expect(within(dialog).getByText("Recording isn't available on phones yet")).toBeInTheDocument();
    expect(screen.queryByTestId('record-panel')).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(screen.queryByTestId('record-unavailable')).not.toBeInTheDocument());
    expect(rec.start).not.toHaveBeenCalled();
  });

  it('the panel shows the picture, the line and "Also transcribe" ticked; nothing starts before Start', async () => {
    const rec = fakeRecording();
    const tr = fakeTranscribe(false);
    await openPanel(rec, tr);
    expect(screen.getByTestId('record-panel-picture')).toBeInTheDocument();
    expect(screen.getByTestId('record-panel-body')).toHaveTextContent('Everyone in the call can download it for 90 days.');
    expect(screen.getByRole('checkbox', { name: 'Also transcribe' })).toBeChecked();
    expect(rec.start).not.toHaveBeenCalled();
  });

  it('Start recording asks "Make sure everyone is ready"; Cancel starts nothing', async () => {
    const rec = fakeRecording();
    const user = await openReady(rec, fakeTranscribe(false));
    await user.click(screen.getByTestId('record-start-cancel'));
    await waitFor(() => expect(screen.queryByTestId('record-start-dialog')).not.toBeInTheDocument());
    expect(rec.start).not.toHaveBeenCalled();
  });

  it('Start starts the recording and, with the box ticked, transcription too', async () => {
    const rec = fakeRecording();
    const tr = fakeTranscribe(false);
    const user = await openReady(rec, tr);
    await user.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(rec.start).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(tr.start).toHaveBeenCalledTimes(1));
  });

  it('(review r2) a start that is refused or fails stays open, says so, starts no transcription, and closes once it works', async () => {
    const rec = fakeRecording({
      start: vi.fn()
        .mockResolvedValueOnce({ ok: false, reason: 'not_in_call' })
        .mockRejectedValueOnce(new Error('network down'))
        .mockResolvedValueOnce({ ok: true }),
    });
    const tr = fakeTranscribe(false);
    const user = await openReady(rec, tr);
    for (const n of [1, 2]) {
      await user.click(await screen.findByTestId('record-start-confirm'));
      await waitFor(() => expect(rec.start).toHaveBeenCalledTimes(n));
      expect(await screen.findByTestId('record-start-failed')).toHaveTextContent("Couldn't start the recording. Try again.");
      expect(screen.getByTestId('record-start-dialog')).toBeInTheDocument();
    }
    expect(tr.start).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('record-start-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-start-dialog')).not.toBeInTheDocument());
    expect(tr.start).toHaveBeenCalledTimes(1);
  });

  it('unticking "Also transcribe" starts the recording only', async () => {
    const rec = fakeRecording();
    const tr = fakeTranscribe(false);
    const user = await openPanel(rec, tr);
    await user.click(screen.getByRole('checkbox', { name: 'Also transcribe' }));
    expect(screen.getByRole('checkbox', { name: 'Also transcribe' })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Start recording' }));
    await user.click(await screen.findByTestId('record-start-confirm'));
    await waitFor(() => expect(rec.start).toHaveBeenCalledTimes(1));
    expect(tr.start).not.toHaveBeenCalled();
  });

  it('while transcription runs the box is ticked and locked, and transcription is not started again', async () => {
    const rec = fakeRecording();
    const tr = fakeTranscribe(true);
    const user = await openPanel(rec, tr);
    const box = screen.getByRole('checkbox', { name: 'Also transcribe' });
    expect(box).toBeChecked();
    expect(box).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Start recording' }));
    await user.click(await screen.findByTestId('record-start-confirm'));
    await waitFor(() => expect(rec.start).toHaveBeenCalledTimes(1));
    expect(tr.start).not.toHaveBeenCalled();
  });

  it('the panel closes from its close button', async () => {
    const user = await openPanel(fakeRecording(), null);
    await user.click(screen.getByRole('button', { name: 'Close recording' }));
    await waitFor(() => expect(screen.queryByTestId('record-panel')).not.toBeInTheDocument());
  });
});

describe('Record panel: stopping', () => {
  async function openStop(rec: CallRecording, tr: TranscribeAction) {
    const user = await openPanel(rec, tr);
    expect(screen.getByTestId('record-panel-live')).toHaveTextContent('This call is being recorded.');
    await user.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect(await screen.findByText('This stops the recording for everyone. Stop?')).toBeInTheDocument();
    return user;
  }

  it('confirming stops the recording and leaves transcription running', async () => {
    const rec = fakeRecording({ snapshot: liveSnapshot });
    const tr = fakeTranscribe(true);
    const user = await openStop(rec, tr);
    expect(screen.getByRole('checkbox', { name: 'Also stop transcribing?' })).not.toBeChecked();
    await user.click(screen.getByTestId('record-stop-confirm'));
    await waitFor(() => expect(rec.stop).toHaveBeenCalledTimes(1));
    expect(tr.stop).not.toHaveBeenCalled();
  });

  it('ticking "Also stop transcribing?" stops both', async () => {
    const rec = fakeRecording({ snapshot: liveSnapshot });
    const tr = fakeTranscribe(true);
    const user = await openStop(rec, tr);
    await user.click(screen.getByRole('checkbox', { name: 'Also stop transcribing?' }));
    await user.click(screen.getByTestId('record-stop-confirm'));
    await waitFor(() => expect(rec.stop).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(tr.stop).toHaveBeenCalledTimes(1));
  });

  it('(review r3) a stop the server did not hear, or a failing transcription stop, stays open, says so, and closes once it works', async () => {
    const rec = fakeRecording({
      snapshot: liveSnapshot,
      stop: vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce(true),
    });
    const tr = { ...fakeTranscribe(true), stop: vi.fn().mockRejectedValue(new Error('transcribe down')) };
    const user = await openStop(rec, tr);
    await user.click(screen.getByRole('checkbox', { name: 'Also stop transcribing?' }));
    for (const n of [1, 2]) {
      await user.click(screen.getByTestId('record-stop-confirm'));
      await waitFor(() => expect(rec.stop).toHaveBeenCalledTimes(n));
      expect(await screen.findByTestId('record-stop-failed')).toHaveTextContent("Couldn't stop the recording for everyone. Try again.");
      expect(screen.getByTestId('record-stop-dialog')).toBeInTheDocument();
    }
    await user.click(screen.getByTestId('record-stop-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-stop-dialog')).not.toBeInTheDocument());
    expect(tr.stop).toHaveBeenCalledTimes(3);
  });

  it('has no transcription question when transcription is off', async () => {
    const rec = fakeRecording({ snapshot: liveSnapshot });
    await openStop(rec, fakeTranscribe(false));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('during this device\'s countdown, Stop cancels at once with no question (spec §1)', async () => {
    const rec = fakeRecording({ snapshot: { live: LIVE, mine: { kind: 'countdown', recordingId: 'rec-1', endsAt: Date.now() + 3000 } } });
    const user = await openPanel(rec, null);
    await user.click(screen.getByRole('button', { name: 'Stop recording' }));
    await waitFor(() => expect(rec.stop).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('record-stop-dialog')).not.toBeInTheDocument();
  });
});

describe('Record panel: review r1', () => {
  it('below 1024 px it opens as a dialog titled "Record this call", with the same Start', async () => {
    const user = userEvent.setup();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(<CallRecordPanel recording={fakeRecording()} transcribe={null} onClose={vi.fn()} asDialog />);
    const dialog = await screen.findByRole('dialog', { name: 'Record this call' });
    expect(within(dialog).getByTestId('record-panel-picture')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Start recording' }));
    expect(await screen.findByText('Make sure everyone is ready')).toBeInTheDocument();
    const radix = [...warn.mock.calls, ...err.mock.calls].map((c) => String(c[0])).filter((m) => /Description|DialogTitle/.test(m));
    expect(radix).toEqual([]);
    warn.mockRestore();
    err.mockRestore();
  });

  it('below 1024 px the dialog closes once the recording starts, and stays open when it fails', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const start = vi.fn().mockResolvedValueOnce({ ok: false, reason: 'failed' }).mockResolvedValueOnce({ ok: true });
    render(<CallRecordPanel recording={fakeRecording({ start })} transcribe={null} onClose={onClose} asDialog />);
    await user.click(await screen.findByRole('button', { name: 'Start recording' }));
    await user.click(await screen.findByTestId('record-start-confirm'));
    expect(await screen.findByTestId('record-start-failed')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('record-start-confirm'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('opening ⋮ puts focus on its Record', async () => {
    const user = userEvent.setup();
    render(<RecordFlow rec={fakeRecording()} tr={null} />);
    await user.click(screen.getByRole('button', { name: 'More options' }));
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Record' })).toHaveFocus());
  });

  it('Escape in the Stop question closes the question only; the panel stays', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<CallRecordPanel recording={fakeRecording({ snapshot: liveSnapshot })} transcribe={null} onClose={onClose} asDialog={false} />);
    await user.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect(await screen.findByTestId('record-stop-dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('record-stop-dialog')).not.toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('record-panel')).toBeInTheDocument();
  });

  it('Escape in the panel itself closes it', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<CallRecordPanel recording={fakeRecording()} transcribe={null} onClose={onClose} asDialog={false} />);
    screen.getByRole('button', { name: 'Start recording' }).focus();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('a countdown Stop that fails is caught (no unhandled rejection)', async () => {
    const user = userEvent.setup();
    const stop = vi.fn().mockRejectedValue(new Error('network down'));
    const rec = fakeRecording({ stop, snapshot: { live: LIVE, mine: { kind: 'countdown', recordingId: 'rec-1', endsAt: Date.now() + 3000 } } });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    render(<CallRecordPanel recording={rec} transcribe={null} onClose={vi.fn()} asDialog={false} />);
    await user.click(screen.getByRole('button', { name: 'Stop recording' }));
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 0));
    process.off('unhandledRejection', unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('⋮ says it opens a menu, and whether it is open', async () => {
    const user = userEvent.setup();
    render(<RecordFlow rec={fakeRecording()} tr={null} />);
    const more = screen.getByRole('button', { name: 'More options' });
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(more).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('CallRecordingPill', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('shows nothing without a recording', () => {
    const { container } = render(<CallRecordingPill recording={undefined} transcribe={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when nothing is recording and this device is off', () => {
    const rec = fakeRecording({ snapshot: { live: null, mine: { kind: 'off' } } });
    const { container } = render(<CallRecordingPill recording={rec} transcribe={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('during the countdown names the starter, counts down, and Stop cancels at once with no question', async () => {
    const user = userEvent.setup();
    const rec = fakeRecording({
      snapshot: { live: LIVE, mine: { kind: 'countdown', recordingId: 'rec-1', endsAt: Date.now() + 3000 } },
    });
    render(<CallRecordingPill recording={rec} transcribe={null} />);
    expect(screen.getByText('Test Person started recording')).toBeInTheDocument();
    expect(screen.getByTestId('call-recording-countdown').textContent).toMatch(/^[1-3]$/);
    await user.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect(rec.stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('This stops the recording for everyone. Stop?')).not.toBeInTheDocument();
  });

  it('while recording it says "Recording" and Stop asks first', async () => {
    const user = userEvent.setup();
    const rec = fakeRecording({ snapshot: liveSnapshot });
    render(<CallRecordingPill recording={rec} transcribe={null} />);
    expect(screen.getByTestId('call-recording-pill-label')).toHaveTextContent('Recording');
    await user.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect(await screen.findByText('This stops the recording for everyone. Stop?')).toBeInTheDocument();
    expect(rec.stop).not.toHaveBeenCalled();
  });

  it('a phone says it is not recorded', () => {
    const rec = fakeRecording({ snapshot: { live: LIVE, mine: { kind: 'cannot', recordingId: 'rec-1', reason: 'phone' } } });
    render(<CallRecordingPill recording={rec} transcribe={null} />);
    expect(screen.getByText('This phone is not recorded')).toBeInTheDocument();
  });

  it('(review r1, spec Risks) while segments go to memory it says the recording may not survive closing the tab', () => {
    const rec = fakeRecording({ snapshot: liveSnapshot, mayNotSurvive: true });
    render(<CallRecordingPill recording={rec} transcribe={null} />);
    expect(screen.getByTestId('call-recording-note')).toHaveTextContent('Recording may not survive closing this tab');
    cleanup();
    render(<CallRecordingPill recording={fakeRecording({ snapshot: liveSnapshot })} transcribe={null} />);
    expect(screen.queryByTestId('call-recording-note')).not.toBeInTheDocument();
  });

  it('an unsupported browser says it is not recorded on this device', () => {
    const rec = fakeRecording({ snapshot: { live: LIVE, mine: { kind: 'cannot', recordingId: 'rec-1', reason: 'unsupported' } } });
    render(<CallRecordingPill recording={rec} transcribe={null} />);
    expect(screen.getByText('Not recorded on this device')).toBeInTheDocument();
  });
});

describe('RecordingUploadNotice', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('shows nothing when nothing is pending', () => {
    const { container } = render(<RecordingUploadNotice uploads={{ pendingSegments: 0, pendingBytes: 0 }} inCall={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing while still in the call', () => {
    const { container } = render(<RecordingUploadNotice uploads={{ pendingSegments: 2, pendingBytes: 1000 }} inCall />);
    expect(container).toBeEmptyDOMElement();
  });

  it('after the call asks to keep the tab open, and the bar rises as bytes are sent', () => {
    const { rerender } = render(<RecordingUploadNotice uploads={{ pendingSegments: 4, pendingBytes: 1000 }} inCall={false} />);
    expect(screen.getByText('Sending your recording')).toBeInTheDocument();
    expect(screen.getByText('Keep this tab open until it is sent.')).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0');
    rerender(<RecordingUploadNotice uploads={{ pendingSegments: 1, pendingBytes: 250 }} inCall={false} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '75');
  });

  it('sits full width on a phone and in the bottom-left corner on wider screens (founder 2026-12-11)', () => {
    render(<RecordingUploadNotice uploads={{ pendingSegments: 1, pendingBytes: 10 }} inCall={false} />);
    const card = screen.getByTestId('recording-upload-notice');
    expect(card).toHaveClass('fixed', 'inset-x-3', 'sm:left-4', 'sm:right-auto', 'sm:w-80');
    // Review r5 (Codex 1, Gemini 1): above the 4rem bottom navigation (and a chat's composer) below lg; lg has no bottom nav.
    expect(card).toHaveClass('bottom-[calc(4.75rem+env(safe-area-inset-bottom))]', 'lg:bottom-4');
    expect(card).not.toHaveClass('mx-auto');
  });

  it('sits above the call screen while that still covers the page, and level with dialogs otherwise (founder 2026-12-12)', () => {
    const { rerender } = render(<RecordingUploadNotice uploads={{ pendingSegments: 1, pendingBytes: 10 }} inCall={false} overScreen />);
    expect(screen.getByTestId('recording-upload-notice')).toHaveClass('z-[60]'); // the call screen is z-50
    rerender(<RecordingUploadNotice uploads={{ pendingSegments: 1, pendingBytes: 10 }} inCall={false} />);
    expect(screen.getByTestId('recording-upload-notice')).toHaveClass('z-50');
  });

  it('goes back under the join question that Rejoin asks over the left-call screen', () => {
    const layer = (ask: { transcribed: boolean } | null) => (
      <CallRecordingLayer uploads={{ pendingSegments: 1, pendingBytes: 10 }} inCall={false} screenOpen onPhone={false}
        joinNotice={{ ask, confirm: async () => true, answer: () => {} }} />
    );
    const { rerender } = render(layer(null));
    expect(screen.getByTestId('recording-upload-notice')).toHaveClass('z-[60]');
    rerender(layer({ transcribed: false }));
    expect(screen.getByTestId('record-join-notice')).toBeInTheDocument();
    expect(screen.getByTestId('recording-upload-notice')).toHaveClass('z-50');
  });

  it('warns before the tab closes only while something is pending', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { rerender } = render(<RecordingUploadNotice uploads={{ pendingSegments: 1, pendingBytes: 10 }} inCall={false} />);
    const added = add.mock.calls.filter((c) => c[0] === 'beforeunload');
    expect(added).toHaveLength(1);
    rerender(<RecordingUploadNotice uploads={{ pendingSegments: 0, pendingBytes: 0 }} inCall={false} />);
    const removed = remove.mock.calls.filter((c) => c[0] === 'beforeunload');
    expect(removed).toHaveLength(1);
    expect(removed[0][1]).toBe(added[0][1]);
  });
});

describe('CallLineRecordings', () => {
  let n = 0;
  const conv = () => `conv-${++n}`;
  const base = {
    recordingId: 'rec-1', callId: 'call-1', startedAt: '2026-12-09T10:00:00Z', stoppedAt: '2026-12-09T10:05:00Z',
    combineState: 'done', devicesTotal: 2, devicesFinished: 2, outputs: [], canDelete: false,
  };

  beforeEach(() => { h.list.mockReset(); h.sign.mockReset(); h.del.mockReset(); });
  afterEach(() => { cleanup(); });

  it('says how many devices have sent while one is still arriving', async () => {
    h.list.mockResolvedValue([{ ...base, combineState: 'waiting', stoppedAt: null, devicesFinished: 1, devicesTotal: 2 }]);
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    expect(await screen.findByText('Recording: still arriving (1 of 2)')).toBeInTheDocument();
  });

  it('lists the combined file and each person\'s track, and signs the pressed one', async () => {
    h.list.mockResolvedValue([{
      ...base,
      outputs: [
        { kind: 'combined', index: 0, bytes: 1 },
        { kind: 'track', index: 1, bytes: 1, user_id: 'user-id-1234', label: 'Name At Combine' }, // the job's label; the current name wins
      ],
    }]);
    h.sign.mockResolvedValue('not-a-web-link');
    const user = userEvent.setup();
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={(id) => (id === 'user-id-1234' ? 'Test Person' : null)} />);
    expect(await screen.findByRole('button', { name: 'Download recording' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: "Download Test Person's track" }));
    await waitFor(() => expect(h.sign).toHaveBeenCalledWith('rec-1', 1));
  });

  it('(review r2, GLM 3) two devices of one person: each track names its device once, as the job labels it', async () => {
    h.list.mockResolvedValue([{
      ...base,
      outputs: [
        { kind: 'combined', index: 0, bytes: 1 },
        { kind: 'track', index: 1, bytes: 1, user_id: 'user-id-1234', label: 'Test Person (computer)' },
        { kind: 'track', index: 2, bytes: 1, user_id: 'user-id-1234', label: 'Test Person (laptop)' },
      ],
    }]);
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={(id) => (id === 'user-id-1234' ? 'Test Person' : null)} />);
    expect(await screen.findByRole('button', { name: "Download Test Person (computer)'s track" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "Download Test Person (laptop)'s track" })).toBeInTheDocument();
  });

  it('never lists a discarded recording', async () => {
    h.list.mockResolvedValue([{ ...base, combineState: 'discarded' }]);
    const { container } = render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await waitFor(() => expect(h.list).toHaveBeenCalled());
    await waitFor(() => expect(container.querySelector('[data-testid="call-line-recordings"]')).not.toBeNull());
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(within(container).queryByText(/Recording:/)).not.toBeInTheDocument();
  });

  it('does not show another call\'s recording', async () => {
    h.list.mockResolvedValue([{ ...base, callId: 'call-2', combineState: 'waiting', stoppedAt: null }]);
    const { container } = render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await waitFor(() => expect(h.list).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
  });

  it('(review r1) a combine that gave up says so, not "still arriving"', async () => {
    h.list.mockResolvedValue([{ ...base, combineState: 'failed', outputs: [] }]);
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    expect(await screen.findByTestId('call-recording-failed')).toHaveTextContent("This recording couldn't be put together.");
    expect(screen.queryByTestId('call-recording-arriving')).not.toBeInTheDocument();
  });

  it('(review r4) while a late device\'s re-run builds new files, the files already combined stay downloadable', async () => {
    h.list.mockResolvedValue([{ ...base, combineState: 'running', devicesFinished: 1, devicesTotal: 2,
      outputs: [{ kind: 'combined', index: 0, bytes: 1 }] }]);
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    expect(await screen.findByTestId('call-recording-downloads')).toBeInTheDocument();
    expect(screen.queryByTestId('call-recording-arriving')).not.toBeInTheDocument();
  });

  it('(review r1) a download whose link cannot be signed says so', async () => {
    h.list.mockResolvedValue([{ ...base, outputs: [{ kind: 'combined', index: 0, bytes: 1 }] }]);
    h.sign.mockRejectedValue(new Error('down'));
    const user = userEvent.setup();
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await user.click(await screen.findByRole('button', { name: 'Download recording' }));
    expect(await screen.findByTestId('call-recording-download-failed')).toHaveTextContent("Couldn't start the download. Try again.");
  });

  it('(review r1) only the starter sees Delete', async () => {
    h.list.mockResolvedValue([{ ...base, outputs: [{ kind: 'combined', index: 0, bytes: 1 }], canDelete: false }]);
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await screen.findByRole('button', { name: 'Download recording' });
    expect(screen.queryByRole('button', { name: 'Delete recording' })).not.toBeInTheDocument();
  });

  it('(review r1) Delete asks first; Cancel deletes nothing; confirming deletes and reads the list again', async () => {
    h.list.mockResolvedValueOnce([{ ...base, outputs: [{ kind: 'combined', index: 0, bytes: 1 }], canDelete: true }]).mockResolvedValue([]);
    h.del.mockResolvedValue(true);
    const user = userEvent.setup();
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await user.click(await screen.findByRole('button', { name: 'Delete recording' }));
    expect(await screen.findByText('Delete this recording for everyone?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(h.del).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Delete recording' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.del).toHaveBeenCalledWith('rec-1'));
    await waitFor(() => expect(h.list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Download recording' })).not.toBeInTheDocument());
  });

  it('(review r1) a delete that fails keeps the dialog open and says so', async () => {
    h.list.mockResolvedValue([{ ...base, outputs: [{ kind: 'combined', index: 0, bytes: 1 }], canDelete: true }]);
    h.del.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await user.click(await screen.findByRole('button', { name: 'Delete recording' }));
    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    expect(await screen.findByTestId('record-delete-failed')).toHaveTextContent("Couldn't delete it. Try again.");
    expect(screen.getByText('Delete this recording for everyone?')).toBeInTheDocument();
  });

  it('(review r1) a chat nothing shows is forgotten: showing it again reads it again', async () => {
    h.list.mockResolvedValue([{ ...base, combineState: 'waiting', stoppedAt: null, devicesFinished: 0 }]);
    const id = conv();
    const first = render(<CallLineRecordings conversationId={id} callId="call-1" nameOf={() => null} />);
    await screen.findByText('Recording: still arriving (0 of 2)');
    first.unmount();
    h.list.mockResolvedValue([{ ...base, outputs: [{ kind: 'combined', index: 0, bytes: 1 }] }]);
    render(<CallLineRecordings conversationId={id} callId="call-1" nameOf={() => null} />);
    expect(await screen.findByRole('button', { name: 'Download recording' })).toBeInTheDocument();
    expect(h.list).toHaveBeenCalledTimes(2);
  });
});
