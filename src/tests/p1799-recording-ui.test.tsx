/**
 * P1799: what a person sees of studio recording: the More sheet's Record row (P1857 D17), the Record panel and its two questions (founder
 * 2026-12-10, as Meet), the call pill, the exit
 * notice, and the call line's recordings.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, within, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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
  readJoinAges: () => Promise.resolve(null),
}));
vi.mock('@/lib/visible-poll', () => ({ startVisiblePoll: () => h.stopper }));

import { useState } from 'react';
import { CallRecordingPill } from '@/app/components/calls/CallRecordingControls';
import { CallMoreSheet } from '@/app/components/calls/room/CallMoreSheet';
import { CallControls } from '@/app/components/calls/CallControls';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';
import { CallRecordPanel } from '@/app/components/calls/CallRecordPanel';
import { RecordingUploadBar, RecordingUploadCard } from '@/app/components/calls/RecordingUploadNotice';
import { useUploadView } from '@/app/components/calls/use-upload-view';
import { CallContext, type CallContextValue } from '@/app/contexts/call-context';
import { endedCallIds } from '@/app/pages/chat/call/call-line';
import { CallLineRow } from '@/app/pages/chat/call/CallLineRow';
import { CallLineRecordings } from '@/app/pages/chat/call/CallLineRecordings';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import type { TranscribeAction } from '@/app/components/calls/CallControls';
import type { RecordingSnapshot } from '@/lib/recording/recording-controller';

const planState = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/plan-service', () => ({ fetchCallPlanState: planState }));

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
  return { on, starting: false, start: vi.fn(), askStart: vi.fn(), tryAgain: vi.fn(), stop: vi.fn() };
}

const liveSnapshot: RecordingSnapshot = { live: LIVE, mine: { kind: 'recording', recordingId: 'rec-1' } };

/** The call screen's wiring, cut down: More opens its sheet, Record opens the panel (P1857 D17; founder 2026-12-10, as Meet). */
function RecordFlow({ rec, tr }: { rec: CallRecording; tr: TranscribeAction | null }) {
  const [more, setMore] = useState<'more' | null>(null);
  const [open, setOpen] = useState(false);
  const sheets = { open: more, show: () => setMore('more'), close: () => setMore(null), hide: () => setMore(null) };
  const ctx = fakeCtx({ call: fakeCall({ status: 'in-call' }), recording: rec });
  return (
    <>
      <button type="button" data-testid="call-more" onClick={() => setMore((m) => (m ? null : 'more'))}>More</button>
      <CallMoreSheet ctx={ctx} transcribe={tr} listening={{ enabled: false } as never} userId="u1" authorNames={{}} isDesktop sheets={sheets} onRecord={() => setOpen(true)} onReviewPrinciple={vi.fn()} onOpenRound={vi.fn()} />
      {open && <CallRecordPanel recording={rec} transcribe={tr} onClose={() => setOpen(false)} asDialog={false} />}
    </>
  );
}

async function openMore(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId('call-more'));
  return screen.findByTestId('call-sheet-more');
}

async function openPanel(rec: CallRecording, tr: TranscribeAction | null) {
  const user = userEvent.setup();
  render(<RecordFlow rec={rec} tr={tr} />);
  await openMore(user);
  await user.click(await screen.findByTestId('call-more-record'));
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
  it('P1857 D85: muted while someone else transcribes, Record does not offer to transcribe; otherwise it does', async () => {
    const held = { on: false, starting: false, held: true, start: vi.fn(), stop: vi.fn() } as unknown as TranscribeAction;
    const user = await openReady(fakeRecording(), held);
    expect(screen.queryByTestId('record-also-transcribe')).toBeNull();
    await user.keyboard('{Escape}');
    cleanup();
    await openPanel(fakeRecording(), { ...held, held: false });
    expect(screen.getByTestId('record-also-transcribe')).toBeInTheDocument();
  });

  it('shows no Record row in More when this device cannot record and is not a phone', async () => {
    const user = userEvent.setup();
    render(<RecordFlow rec={fakeRecording({ canRecord: false })} tr={null} />);
    await openMore(user);
    expect(screen.queryByTestId('call-more-record')).toBeNull();
  });

  it('(2026-12-10) the dock has no Record button: Record is a row in More', async () => {
    render(
      <CallControls model={{ mode: 'connected', direct: false } as never} ctx={fakeCtx({ call: fakeCall({ status: 'in-call' }), recording: fakeRecording() })}
        chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()} isDesktop moreOpen={false} onMore={vi.fn()} />,
    );
    expect(screen.queryByRole('button', { name: 'Record' })).toBeNull();
    expect(screen.queryByTestId('call-more-record')).toBeNull();
    expect(screen.getByTestId('call-more')).toBeInTheDocument();
    cleanup();
    const user = userEvent.setup();
    render(<RecordFlow rec={fakeRecording()} tr={null} />);
    await openMore(user);
    expect(screen.getByTestId('call-more-record')).toHaveTextContent('Start recording');
  });

  it('(Part 1, review r2) on a phone, Record says recording is not available there, and never starts', async () => {
    const user = userEvent.setup();
    const rec = fakeRecording({ canRecord: false, onPhone: true });
    render(<RecordFlow rec={rec} tr={null} />);
    await openMore(user);
    await user.click(await screen.findByTestId('call-more-record'));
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
    expect(screen.getByRole('checkbox', { name: 'Also AI transcribe' })).toBeChecked();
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
    await user.click(screen.getByRole('checkbox', { name: 'Also AI transcribe' }));
    expect(screen.getByRole('checkbox', { name: 'Also AI transcribe' })).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Start recording' }));
    await user.click(await screen.findByTestId('record-start-confirm'));
    await waitFor(() => expect(rec.start).toHaveBeenCalledTimes(1));
    expect(tr.start).not.toHaveBeenCalled();
  });

  it('while transcription runs the box is ticked and locked, and transcription is not started again', async () => {
    const rec = fakeRecording();
    const tr = fakeTranscribe(true);
    const user = await openPanel(rec, tr);
    const box = screen.getByRole('checkbox', { name: 'Also AI transcribe' });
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
  /** Founder 2026-12-14: while it records, More's Record row is "Stop recording" and asks by itself; no panel in between (P1857 D17). */
  async function openStop(rec: CallRecording, tr: TranscribeAction | null) {
    const user = userEvent.setup();
    render(<RecordFlow rec={rec} tr={tr} />);
    await openMore(user);
    expect(screen.getByTestId('call-more-record')).toHaveTextContent('Stop recording');
    await user.click(screen.getByTestId('call-more-record'));
    expect(screen.queryByTestId('record-panel')).toBeNull();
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

  it('a tick left by Cancel is gone the next time', async () => {
    const rec = fakeRecording({ snapshot: liveSnapshot });
    const tr = fakeTranscribe(true);
    const user = await openStop(rec, tr);
    await user.click(screen.getByRole('checkbox', { name: 'Also stop transcribing?' }));
    await user.click(screen.getByTestId('record-stop-cancel'));
    // The sheet stays open behind the question; its Record row asks again.
    await user.click(await screen.findByTestId('call-more-record'));
    expect(await screen.findByRole('checkbox', { name: 'Also stop transcribing?' })).not.toBeChecked();
  });

  it.each(['menu', 'label', 'panel'] as const)('a question opened from the %s goes when its recording ends, even if a new one has started', async (from) => {
    const user = userEvent.setup();
    const at = (id: string) => {
      const rec = fakeRecording({ snapshot: { live: { ...LIVE, recordingId: id }, mine: { kind: 'recording', recordingId: id } } });
      if (from === 'menu') return <RecordFlow rec={rec} tr={null} />;
      if (from === 'label') return <CallRecordingPill recording={rec} transcribe={null} />;
      return <CallRecordPanel recording={rec} transcribe={null} onClose={vi.fn()} asDialog={false} />;
    };
    const { rerender } = render(at('rec-1'));
    if (from === 'menu') await openMore(user);
    await user.click(from === 'menu' ? await screen.findByTestId('call-more-record') : await screen.findByRole('button', { name: 'Stop recording' }));
    expect(await screen.findByTestId('record-stop-dialog')).toBeInTheDocument();
    rerender(at('rec-2'));
    await waitFor(() => expect(screen.queryByTestId('record-stop-dialog')).toBeNull());
  });

  it('has no transcription question when transcription is off', async () => {
    const rec = fakeRecording({ snapshot: liveSnapshot });
    await openStop(rec, fakeTranscribe(false));
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('during this device\'s countdown, Stop cancels at once with no question (spec §1)', async () => {
    const rec = fakeRecording({ snapshot: { live: LIVE, mine: { kind: 'countdown', recordingId: 'rec-1', endsAt: Date.now() + 3000 } } });
    const user = userEvent.setup();
    render(<RecordFlow rec={rec} tr={null} />);
    await openMore(user);
    await user.click(await screen.findByTestId('call-more-record'));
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

  // P1857 D17: More is a sheet; opening it puts focus in the sheet, which holds Record.
  it('opening More puts focus in its sheet, which holds Record', async () => {
    const user = userEvent.setup();
    render(<RecordFlow rec={fakeRecording()} tr={null} />);
    const sheet = await openMore(user);
    await waitFor(() => expect(sheet).toHaveFocus());
    expect(sheet).toContainElement(screen.getByTestId('call-more-record'));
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

  it('More says it opens a menu, and whether it is open', () => {
    const dock = (moreOpen: boolean) => (
      <CallControls model={{ mode: 'connected', direct: false } as never} ctx={fakeCtx({ call: fakeCall({ status: 'in-call' }), recording: fakeRecording() })}
        chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()} isDesktop moreOpen={moreOpen} onMore={vi.fn()} />
    );
    const view = render(dock(false));
    const more = screen.getByTestId('call-more');
    expect(more).toHaveAttribute('aria-haspopup', 'menu');
    expect(more).toHaveAttribute('aria-expanded', 'false');
    view.rerender(dock(true));
    expect(screen.getByTestId('call-more')).toHaveAttribute('aria-expanded', 'true');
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

describe('what is left to upload after a call (founder 2026-12-14)', () => {
  type Pending = { pendingSegments: number; pendingBytes: number; unsaved?: boolean };
  function Upload({ uploads, inCall = false, recording = false, screenOpen = false, part }: { uploads: Pending; inCall?: boolean; recording?: boolean; screenOpen?: boolean; part: 'card' | 'bar' }) {
    const upload = useUploadView(uploads, inCall, recording);
    return (
      <CallContext.Provider value={{ upload, screenOpen } as CallContextValue}>
        {part === 'card' ? <RecordingUploadCard /> : <RecordingUploadBar />}
      </CallContext.Provider>
    );
  }
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it.each(['card', 'bar'] as const)('the %s shows nothing when nothing is pending, or still in the call', (part) => {
    const { container, rerender } = render(<Upload part={part} uploads={{ pendingSegments: 0, pendingBytes: 0 }} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<Upload part={part} uploads={{ pendingSegments: 2, pendingBytes: 1000 }} inCall />);
    expect(container).toBeEmptyDOMElement();
  });

  it.each(['card', 'bar'] as const)('the %s says Uploading, a bar, how long and what closing the tab does', (part) => {
    vi.useFakeTimers();
    const { rerender } = render(<Upload part={part} uploads={{ pendingSegments: 4, pendingBytes: 1000 }} />);
    expect(screen.getByText('Uploading your recording')).toBeInTheDocument();
    expect(screen.getByText('Keep this tab open. If you close it, the upload continues next time you open Clarity Pledge in this browser.')).toBeInTheDocument();
    expect(screen.queryByTestId('recording-upload-time-left')).toBeNull(); // P1853: nothing to tell yet
    act(() => { vi.advanceTimersByTime(30_000); });
    rerender(<Upload part={part} uploads={{ pendingSegments: 3, pendingBytes: 750 }} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    expect(screen.getByTestId('recording-upload-time-left')).toHaveTextContent(/^about 2 min left$/);
    expect(screen.getByTestId(`recording-upload-${part}`)).not.toHaveTextContent('%');
  });

  it.each(['card', 'bar'] as const)('the %s promises nothing after closing the tab when part is only in memory', (part) => {
    render(<Upload part={part} uploads={{ pendingSegments: 1, pendingBytes: 10, unsaved: true }} />);
    expect(screen.getByText(/closing the tab would lose part of your recording/)).toBeInTheDocument();
    expect(screen.queryByText(/the upload continues next time/)).toBeNull();
  });

  it('a last piece saved after the call ended does not send the bar back to 0, and 100% never shows while something is left', () => {
    const { rerender } = render(<Upload part="bar" uploads={{ pendingSegments: 2, pendingBytes: 2000 }} />);
    rerender(<Upload part="bar" uploads={{ pendingSegments: 1, pendingBytes: 1000 }} />);
    rerender(<Upload part="bar" uploads={{ pendingSegments: 2, pendingBytes: 3000 }} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    rerender(<Upload part="bar" uploads={{ pendingSegments: 1, pendingBytes: 1 }} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '99');
  });

  it('on a stalled connection the time left grows instead of standing still', () => {
    vi.useFakeTimers();
    const { rerender } = render(<Upload part="bar" uploads={{ pendingSegments: 2, pendingBytes: 1000 }} />);
    act(() => { vi.advanceTimersByTime(60_000); });
    rerender(<Upload part="bar" uploads={{ pendingSegments: 1, pendingBytes: 500 }} />);
    expect(screen.getByTestId('recording-upload-time-left')).toHaveTextContent(/^about 1 min left$/);
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(screen.getByTestId('recording-upload-time-left')).toHaveTextContent(/^about 3 min left$/);
  });

  it('gives no time from the first seconds alone', () => {
    vi.useFakeTimers();
    const { rerender } = render(<Upload part="bar" uploads={{ pendingSegments: 4, pendingBytes: 1000 }} />);
    act(() => { vi.advanceTimersByTime(1000); });
    rerender(<Upload part="bar" uploads={{ pendingSegments: 3, pendingBytes: 900 }} />);
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '10');
    expect(screen.queryByTestId('recording-upload-time-left')).toBeNull();
  });

  it('the bar is in the page flow, so it covers nothing, and gives way while the call screen is open', () => {
    const { rerender } = render(<Upload part="bar" uploads={{ pendingSegments: 1, pendingBytes: 10 }} />);
    expect(screen.getByTestId('recording-upload-bar').className).not.toMatch(/fixed|absolute/);
    rerender(<Upload part="bar" uploads={{ pendingSegments: 1, pendingBytes: 10 }} screenOpen />);
    expect(screen.queryByTestId('recording-upload-bar')).toBeNull();
  });

  it('warns before the tab closes while this device records, even with nothing queued', () => {
    const add = vi.spyOn(window, 'addEventListener');
    render(<Upload part="bar" uploads={{ pendingSegments: 0, pendingBytes: 0 }} inCall recording />);
    expect(add.mock.calls.filter((c) => c[0] === 'beforeunload')).toHaveLength(1);
  });

  it('warns before the tab closes only while something is pending', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { rerender } = render(<Upload part="bar" uploads={{ pendingSegments: 1, pendingBytes: 10 }} />);
    const added = add.mock.calls.filter((c) => c[0] === 'beforeunload');
    expect(added).toHaveLength(1);
    rerender(<Upload part="bar" uploads={{ pendingSegments: 0, pendingBytes: 0 }} />);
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
    expect(await screen.findByText('Uploading (1 of 2 done)')).toBeInTheDocument();
  });

  it.each([
    ['once everyone has uploaded', { combineState: 'waiting' }, 'Processing video'],
    ['while it is joined without a device that never finished', { combineState: 'running', devicesFinished: 1 }, 'Processing video'],
    ['not while the call is still recorded', { combineState: 'waiting', stoppedAt: null }, 'Uploading (2 of 2 done)'],
  ])('says the video is being processed: %s', async (_n, over, text) => {
    h.list.mockResolvedValue([{ ...base, ...over }]);
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  const downloads = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Download' }));
    return screen.findByRole('menu');
  };
  const two = [
    { kind: 'combined', index: 0, bytes: 84_200_000 },
    { kind: 'track', index: 1, bytes: 1_840_000_000, user_id: 'user-id-1234', label: 'Name At Combine' }, // the job's label; the current name wins
    { kind: 'track', index: 2, bytes: 40_000_000, user_id: 'user-id-5678', label: 'Gone Person' }, // the chat no longer knows them
  ];
  const nameOf = (id: string) => (id === 'user-id-1234' ? 'Test Person' : null);

  it('(founder 2026-12-14) is one row: Recording, its length, and one Download link', async () => {
    h.list.mockResolvedValue([{ ...base, outputs: two }]);
    const { container } = render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={nameOf} />);
    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.getByText('Recording')).toBeInTheDocument();
    expect(screen.getByTestId('call-recording-meta')).toHaveTextContent(/· 5 min$/);
    expect(screen.getAllByRole('button')).toHaveLength(1); // only the starter has Delete
    expect(container.textContent).not.toMatch(/track/i);
  });

  it('(founder 2026-12-14) Download lists everyone together and each person\'s own video, by name and size; the file is named for the chat, the day and the person', async () => {
    h.list.mockResolvedValue([{ ...base, outputs: two }]);
    h.sign.mockResolvedValue('not-a-web-link');
    const user = userEvent.setup();
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={nameOf} chatName="Ann Lee" />);
    const m = await downloads(user);
    expect(within(m).getByText('Separate videos')).toBeInTheDocument();
    expect(within(m).getAllByRole('menuitem').map((e) => e.textContent)).toEqual(['Everyone together84 MB', 'Test Person1.8 GB', 'Gone Person40 MB']);
    expect(m.textContent).not.toMatch(/track/i);
    await user.click(within(m).getByRole('menuitem', { name: /Test Person/ }));
    await waitFor(() => expect(h.sign).toHaveBeenCalledWith('rec-1', 1, 'Ann Lee 2026-12-09 Test Person'));
    await user.click(within(await downloads(user)).getByRole('menuitem', { name: /Everyone together/ }));
    await waitFor(() => expect(h.sign).toHaveBeenCalledWith('rec-1', 0, 'Ann Lee 2026-12-09'));
  });

  it('(review r2, GLM 3) two devices of one person: each video names its device once, as the job labels it', async () => {
    h.list.mockResolvedValue([{
      ...base,
      outputs: [
        { kind: 'combined', index: 0, bytes: 1 },
        { kind: 'track', index: 1, bytes: 1, user_id: 'user-id-1234', label: 'Test Person (computer)' },
        { kind: 'track', index: 2, bytes: 1, user_id: 'user-id-1234', label: 'Test Person (laptop)' },
      ],
    }]);
    const user = userEvent.setup();
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={nameOf} />);
    expect((await downloads(user).then((m) => within(m).getAllByRole('menuitem'))).map((e) => e.textContent)).toEqual(['Everyone together1 MB', 'Test Person (computer)1 MB', 'Test Person (laptop)1 MB']);
  });

  it('(founder 2026-12-14) a group call has a start and an end line: its recording shows once, under the end line', async () => {
    h.list.mockResolvedValue([{ ...base, outputs: two }]);
    const c = conv();
    const line = (id: string, o: string, ended: string[]) => (
      <CallLineRow id={id} conversationId={c} body={JSON.stringify({ o, s: 60, v: true, c: 'call-1' })} authorId={null} createdAt="2026-12-09T10:00:00Z"
        viewerId="me" direct={false} endedCalls={new Set(ended)} />
    );
    const { rerender } = render(<ul>{line('m1', 'started', [])}</ul>);
    expect(await screen.findAllByTestId('call-recording-entry')).toHaveLength(1); // still running, or its end line is not loaded
    rerender(<ul>{line('m1', 'started', ['call-1'])}{line('m2', 'ended', ['call-1'])}</ul>);
    await waitFor(() => expect(screen.getAllByTestId('call-recording-entry')).toHaveLength(1));
    expect(within(screen.getAllByTestId('call-line')[1]).getByTestId('call-recording-entry')).toBeInTheDocument();
    expect([...endedCallIds([{ systemKind: 'call', body: '{"o":"started","c":"a"}' }, { systemKind: 'call', body: '{"o":"ended","c":"b"}' }, { systemKind: null, body: '{"o":"ended","c":"d"}' }])]).toEqual(['b']);
  });

  it('never lists a discarded recording', async () => {
    h.list.mockResolvedValue([{ ...base, combineState: 'discarded' }]);
    const { container } = render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await waitFor(() => expect(h.list).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(container).toBeEmptyDOMElement();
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
    expect(await screen.findByTestId('call-recording-download')).toBeInTheDocument();
    expect(screen.queryByTestId('call-recording-arriving')).not.toBeInTheDocument();
  });

  it('(review r1) a download whose link cannot be signed says so', async () => {
    h.list.mockResolvedValue([{ ...base, outputs: [{ kind: 'combined', index: 0, bytes: 1 }] }]);
    h.sign.mockRejectedValue(new Error('down'));
    const user = userEvent.setup();
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await user.click(within(await downloads(user)).getByRole('menuitem', { name: /Everyone together/ }));
    expect(await screen.findByTestId('call-recording-download-failed')).toHaveTextContent("Couldn't start the download. Try again.");
  });

  it('(review r1) only the starter sees Delete', async () => {
    h.list.mockResolvedValue([{ ...base, outputs: [{ kind: 'combined', index: 0, bytes: 1 }], canDelete: false }]);
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await screen.findByRole('button', { name: 'Download' });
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
    await user.click(await screen.findByRole('button', { name: 'Delete recording' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.del).toHaveBeenCalledWith('rec-1'));
    await waitFor(() => expect(h.list).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Download' })).not.toBeInTheDocument());
  });

  it('(review r1) a delete that fails keeps the dialog open and says so', async () => {
    h.list.mockResolvedValue([{ ...base, outputs: [{ kind: 'combined', index: 0, bytes: 1 }], canDelete: true }]);
    h.del.mockResolvedValue(false);
    const user = userEvent.setup();
    render(<CallLineRecordings conversationId={conv()} callId="call-1" nameOf={() => null} />);
    await user.click(await screen.findByRole('button', { name: 'Delete recording' }));
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByTestId('record-delete-failed')).toHaveTextContent("Couldn't delete it. Try again.");
    expect(screen.getByText('Delete this recording for everyone?')).toBeInTheDocument();
  });

  it('(finish r1) a call that ends in a chat already showing an older call gets its Recording row', async () => {
    h.list.mockResolvedValue([]);
    const { rerender } = render(<CallLineRecordings conversationId="conv-open" callId="old" nameOf={() => null} />);
    await waitFor(() => expect(h.list).toHaveBeenCalledTimes(1));
    h.list.mockResolvedValue([{ ...base, callId: 'new' }]);
    rerender(<><CallLineRecordings conversationId="conv-open" callId="old" nameOf={() => null} /><CallLineRecordings conversationId="conv-open" callId="new" nameOf={() => null} /></>);
    expect(await screen.findByTestId('call-recording-entry')).toBeInTheDocument();
  });

  it('(review r1) a chat nothing shows is forgotten: showing it again reads it again', async () => {
    h.list.mockResolvedValue([{ ...base, combineState: 'waiting', stoppedAt: null, devicesFinished: 0 }]);
    const id = conv();
    const first = render(<CallLineRecordings conversationId={id} callId="call-1" nameOf={() => null} />);
    await screen.findByText('Uploading (0 of 2 done)');
    first.unmount();
    h.list.mockResolvedValue([{ ...base, outputs: [{ kind: 'combined', index: 0, bytes: 1 }] }]);
    render(<CallLineRecordings conversationId={id} callId="call-1" nameOf={() => null} />);
    expect(await screen.findByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(h.list).toHaveBeenCalledTimes(2);
  });
});

describe('Record panel: recording is part of Premium, by the host of the call (founder test 2026-12-14)', () => {
  const panel = (over: Partial<CallRecording> = {}) => {
    const rec = fakeRecording(over);
    render(<MemoryRouter><CallRecordPanel conversationId="conv-1" recording={rec} transcribe={null} onClose={vi.fn()} asDialog={false} /></MemoryRouter>);
    return rec;
  };

  it('a free host sees that it is part of Premium, with the upgrade button and no Start', async () => {
    planState.mockResolvedValue({ is_host: true, host_limited: true });
    panel();
    expect(screen.queryByTestId('record-panel-start')).toBeNull(); // never flashes up while the plan is being read
    expect(await screen.findByText('Video recording is part of Premium.')).toBeInTheDocument();
    // P1894: the button names Premium and the link names its period.
    expect(screen.getByRole('link', { name: 'Upgrade to Premium' })).toHaveAttribute('href', '/pricing?period=yearly');
    expect(screen.queryByTestId('record-panel-start')).toBeNull();
  });

  // P1857 round 2, D36: the line and the host's upgrade sit right under the explanation, not at the foot of the panel.
  it('the plan line comes right after the explanation, outside the foot of the panel', async () => {
    planState.mockResolvedValue({ is_host: true, host_limited: true });
    panel();
    const line = await screen.findByTestId('record-panel-plan');
    expect(screen.getByTestId('record-panel-body').nextElementSibling).toBe(line);
    expect(line.closest('.mt-auto')).toBeNull();
  });

  it("anyone else on a free host's call sees why, with no button", async () => {
    planState.mockResolvedValue({ is_host: false, host_limited: true });
    panel();
    expect(await screen.findByText("The host's free plan doesn't include video recording.")).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByTestId('record-panel-start')).toBeNull();
  });

  it('a Premium host, or a plan that could not be read, leaves Start', async () => {
    planState.mockResolvedValue({ is_host: true, host_limited: false });
    panel();
    expect(await screen.findByTestId('record-panel-start')).toBeInTheDocument();
    cleanup();
    planState.mockRejectedValue(new Error('offline'));
    panel();
    expect(await screen.findByTestId('record-panel-start')).toBeInTheDocument();
  });

  it('(finish r1) a plan read that never answers leaves Start after 3 s', () => {
    vi.useFakeTimers();
    try {
      planState.mockReturnValue(new Promise(() => {}));
      panel();
      expect(screen.queryByTestId('record-panel-start')).toBeNull();
      act(() => { vi.advanceTimersByTime(3_000); });
      expect(screen.getByTestId('record-panel-start')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the server refusing the start for the plan says the same, and the question closes', async () => {
    planState.mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    panel({ start: vi.fn().mockResolvedValue({ ok: false, reason: 'plan_other' }) });
    await user.click(await screen.findByTestId('record-panel-start'));
    await user.click(screen.getByTestId('record-start-confirm'));
    expect(await screen.findByText("The host's free plan doesn't include video recording.")).toBeInTheDocument();
    expect(screen.queryByTestId('record-start-dialog')).toBeNull();
  });

  it('a recording that already runs keeps Stop on a free call', async () => {
    planState.mockResolvedValue({ is_host: true, host_limited: true });
    panel({ snapshot: liveSnapshot });
    await waitFor(() => expect(planState).toHaveBeenCalled());
    expect(screen.getByTestId('record-panel-stop')).toBeInTheDocument();
    expect(screen.queryByTestId('record-panel-plan')).toBeNull();
  });
});
