/**
 * P1783: one number in the journey, the ⓘ that says why it is the lower one, and Stop asks first.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import type { ListeningCheck } from '@/app/data/call-listening-game';

const h = vi.hoisted(() => ({ phase: 'capturing' as string, toastError: vi.fn(), seat: null as null | { roomId: string; memberId: string }, others: vi.fn() }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => ({ phase: h.phase, stopping: false, roomId: h.seat?.roomId ?? null, memberId: h.seat?.memberId ?? null }) }));
vi.mock('@/app/data/transcribe-capture-status', () => ({ countOthersInTranscript: h.others }));
vi.mock('sonner', () => ({ toast: { error: h.toastError } }));

import { RoundJourneyCard } from '@/app/pages/chat/call/RoundJourney';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { StopCaptureButton } from '@/app/components/session/capture-controls';
import { STOP_CONFIRM_COPY } from '@/app/components/session/confirm-stop';

const card = (viewer: 'speaker' | 'listener' | 'watcher') =>
  render(<RoundJourneyCard viewer={viewer} speakerName="Sam" listenerName="Lee" check1={{ speakerRating: 5, listenerRating: 7 } as ListeningCheck} liveBelief={7} liveConfidence={6} />);

describe('the journey shows one number', () => {
  // P1857 D9: "Shared understanding" large, then one line per person with that person's number now. The start is still
  // not printed as a number: it is in the line's accessible name and in the dots.
  it('no start → now numbers on screen; each line shows only the number now and is named with both; the shared number is the large one', () => {
    card('speaker');
    const rows = screen.getAllByTestId('journey-row');
    expect(rows.map((r) => r.textContent)).toEqual(['Lee6', 'You7']);
    expect(screen.getAllByTestId('journey-now').map((n) => n.textContent)).toEqual(['6', '7']);
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      'Lee: started at 7, now 6 out of 10',
      'You: started at 5, now 7 out of 10',
    ]);
    expect(screen.getByTestId('listening-journey-section').textContent).not.toContain('→');
    expect(screen.getByTestId('listening-shared-understanding').textContent).toMatch(/Shared understanding6\/10$/);
  });
});

describe('the ⓘ says why the shared number is the lower one', () => {
  it('a 40 px button named "What is shared understanding?"; short answer, Why? adds the long text and becomes Less', async () => {
    card('listener');
    const info = screen.getByRole('button', { name: LISTENING_GAME_UI.sharedInfoLabel });
    expect(info.className).toMatch(/\bh-10\b/);
    expect(info.className).toMatch(/\bw-10\b/);
    fireEvent.click(info);
    const sheet = await screen.findByTestId('shared-understanding-info-sheet');
    expect(sheet.textContent).toContain("Shared understanding is the lower of the listener's and the speaker's numbers. It's verified once both have given their number after the listener explained it back.");
    expect(screen.queryByTestId('shared-understanding-info-long')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));
    const long = screen.getByTestId('shared-understanding-info-long');
    expect([...long.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'Assumed shared understanding: each believes the listener understands, but nobody has checked.',
      "Verified shared understanding: the listener explained the experience or reasoning behind the speaker's story back in their own words, and both then gave a number.",
      'If the listener says 9 and the speaker says 3, their shared understanding is 3, the lower of the two numbers.',
      "Why the lower one? Because it's the only level that's common knowledge: both know it, and both know that they both know it. The listener can't claim that for 9, because the speaker said 3.",
    ]);
    expect(screen.getByRole('button', { name: 'Less' })).toBeTruthy();
  });

  it('a watcher reads the same text (it names the listener and the speaker)', async () => {
    card('watcher');
    fireEvent.click(screen.getByRole('button', { name: LISTENING_GAME_UI.sharedInfoLabel }));
    expect((await screen.findByTestId('shared-understanding-info-sheet')).textContent).toContain(LISTENING_GAME_UI.sharedInfoShort);
  });

  it('Escape closes it, focus returns to the ⓘ, and opening again starts from the short answer', async () => {
    card('speaker');
    const info = screen.getByRole('button', { name: LISTENING_GAME_UI.sharedInfoLabel });
    fireEvent.click(info);
    fireEvent.click(await screen.findByRole('button', { name: 'Why?' }));
    fireEvent.keyDown(screen.getByTestId('shared-understanding-info-sheet'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('shared-understanding-info-sheet')).toBeNull());
    expect(document.activeElement).toBe(info);
    fireEvent.click(info);
    await screen.findByTestId('shared-understanding-info-sheet');
    expect(screen.queryByTestId('shared-understanding-info-long')).toBeNull();
  });

  it('the ⓘ again closes it', async () => {
    card('speaker');
    const info = screen.getByRole('button', { name: LISTENING_GAME_UI.sharedInfoLabel });
    fireEvent.click(info);
    await screen.findByTestId('shared-understanding-info-sheet');
    fireEvent.click(info);
    await waitFor(() => expect(screen.queryByTestId('shared-understanding-info-sheet')).toBeNull());
  });
});

describe('Stop asks first', () => {
  beforeEach(() => { h.phase = 'capturing'; h.toastError.mockReset(); h.seat = null; h.others.mockReset(); });

  it('asks the question with focus on Cancel; Cancel leaves it running', async () => {
    const stop = vi.fn();
    render(<StopCaptureButton onClick={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    expect(await screen.findByText(STOP_CONFIRM_COPY.question)).toBeTruthy();
    const cancel = screen.getByTestId('stop-confirm-cancel');
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByTestId('stop-confirm-dialog')).toBeNull());
    expect(stop).not.toHaveBeenCalled();
  });

  it('Escape leaves it running', async () => {
    const stop = vi.fn();
    render(<StopCaptureButton onClick={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    fireEvent.keyDown(await screen.findByTestId('stop-confirm-dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('stop-confirm-dialog')).toBeNull());
    expect(stop).not.toHaveBeenCalled();
  });

  it('Stop disables both buttons and reads "Stopping…" until done, then closes; a second press stops nothing more', async () => {
    let done!: () => void;
    const stop = vi.fn(() => new Promise<void>((r) => { done = r; }));
    render(<StopCaptureButton onClick={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    const go = await screen.findByTestId('stop-confirm-stop');
    fireEvent.click(go);
    expect(go.textContent).toBe('Stopping…');
    expect((go as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('stop-confirm-cancel') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(go);
    expect(stop).toHaveBeenCalledTimes(1);
    await act(async () => { done(); });
    await waitFor(() => expect(screen.queryByTestId('stop-confirm-dialog')).toBeNull());
  });

  it('a failed stop closes the question and says so', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<StopCaptureButton onClick={() => Promise.reject(new Error('offline'))} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    fireEvent.click(await screen.findByTestId('stop-confirm-stop'));
    await waitFor(() => expect(screen.queryByTestId('stop-confirm-dialog')).toBeNull());
    expect(h.toastError).toHaveBeenCalledWith('Could not stop the transcription. Try again.');
  });

  it('closes by itself when the transcript stops some other way', async () => {
    const stop = vi.fn();
    const view = render(<StopCaptureButton onClick={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    await screen.findByTestId('stop-confirm-dialog');
    h.phase = 'idle';
    view.rerender(<StopCaptureButton onClick={stop} />);
    await waitFor(() => expect(screen.queryByTestId('stop-confirm-dialog')).toBeNull());
    expect(stop).not.toHaveBeenCalled();
  });

  // Founder change after the first test: ask only when it ends the transcript for someone else.
  it('alone in the transcript, Stop stops at once with no question', async () => {
    h.seat = { roomId: 'room-1', memberId: 'member-1' };
    h.others.mockResolvedValue(0);
    const stop = vi.fn();
    render(<StopCaptureButton onClick={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    await waitFor(() => expect(stop).toHaveBeenCalledTimes(1));
    expect(h.others).toHaveBeenCalledWith('room-1', 'member-1');
    expect(screen.queryByTestId('stop-confirm-dialog')).toBeNull();
  });

  it('with someone else still in it, Stop asks', async () => {
    h.seat = { roomId: 'room-1', memberId: 'member-1' };
    h.others.mockResolvedValue(1);
    const stop = vi.fn();
    render(<StopCaptureButton onClick={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    expect(await screen.findByTestId('stop-confirm-dialog')).toBeTruthy();
    expect(stop).not.toHaveBeenCalled();
  });

  it('when who else is there cannot be read, Stop asks (the safe side)', async () => {
    h.seat = { roomId: 'room-1', memberId: 'member-1' };
    h.others.mockResolvedValue(null);
    const stop = vi.fn();
    render(<StopCaptureButton onClick={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    expect(await screen.findByTestId('stop-confirm-dialog')).toBeTruthy();
    expect(stop).not.toHaveBeenCalled();
  });

  // Review round 1 (Opus): the call screen's Escape stands down only for an alert dialog, so the question must be one.
  it('the question is a modal alert dialog (Escape cancels it without minimising the call)', async () => {
    render(<StopCaptureButton onClick={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    const dialog = await screen.findByTestId('stop-confirm-dialog');
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.querySelector('[role="alertdialog"][aria-modal="true"]')).toBe(dialog);
  });

  // Review round 1 (Gemini, GLM, Codex): while it checks who else is there, Stop reads as busy and a second press does nothing.
  it('while checking who else is there, Stop is disabled and asks the server once', async () => {
    h.seat = { roomId: 'room-1', memberId: 'member-1' };
    let answer!: (n: number) => void;
    h.others.mockReturnValue(new Promise<number>((r) => { answer = r; }));
    render(<StopCaptureButton onClick={vi.fn()} />);
    const btn = screen.getByRole('button', { name: 'Stop transcribing' }) as HTMLButtonElement;
    fireEvent.click(btn);
    await waitFor(() => expect(btn.disabled).toBe(true));
    fireEvent.click(btn);
    expect(h.others).toHaveBeenCalledTimes(1);
    await act(async () => { answer(1); });
    expect(await screen.findByTestId('stop-confirm-dialog')).toBeTruthy();
    expect(btn.disabled).toBe(false);
  });

  // Review round 1 (Gemini): the transcript stopped elsewhere while the check ran, so nothing is stopped or asked.
  it('a check that answers after the transcript already stopped neither stops nor asks', async () => {
    h.seat = { roomId: 'room-1', memberId: 'member-1' };
    let answer!: (n: number) => void;
    h.others.mockReturnValue(new Promise<number>((r) => { answer = r; }));
    const stop = vi.fn();
    const view = render(<StopCaptureButton onClick={stop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop transcribing' }));
    h.phase = 'idle';
    view.rerender(<StopCaptureButton onClick={stop} />);
    await act(async () => { answer(0); });
    expect(stop).not.toHaveBeenCalled();
    expect(screen.queryByTestId('stop-confirm-dialog')).toBeNull();
  });
});
