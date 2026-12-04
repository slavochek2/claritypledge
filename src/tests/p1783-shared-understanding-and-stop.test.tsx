/**
 * P1783: one number in the journey, the ⓘ that says why it is the lower one, and Stop asks first.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import type { ListeningCheck } from '@/app/data/call-listening-game';

const h = vi.hoisted(() => ({ phase: 'capturing' as string, toastError: vi.fn() }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => ({ phase: h.phase, stopping: false }) }));
vi.mock('sonner', () => ({ toast: { error: h.toastError } }));

import { RoundJourneyCard } from '@/app/pages/chat/call/ListeningRoundSections';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { StopCaptureButton } from '@/app/components/session/capture-controls';
import { STOP_CONFIRM_COPY } from '@/app/components/session/confirm-stop';

const card = (viewer: 'speaker' | 'listener' | 'watcher') =>
  render(<RoundJourneyCard viewer={viewer} speakerName="Sam" listenerName="Lee" check1={{ speakerRating: 5, listenerRating: 7 } as ListeningCheck} liveBelief={7} liveConfidence={6} />);

describe('the journey shows one number', () => {
  it('no start → now numbers on screen; each row is named with them; the only number is the shared one', () => {
    card('speaker');
    const rows = screen.getAllByTestId('journey-row');
    for (const r of rows) expect(r.textContent).not.toMatch(/\d/);
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      "Lee's belief: started at 7, now 6 out of 10",
      'Your belief: started at 5, now 7 out of 10',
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
    expect(sheet.textContent).toContain('The lower of your two numbers. Understanding is only shared as far as you both believe it.');
    expect(screen.queryByTestId('shared-understanding-info-long')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Why?' }));
    expect(screen.getByTestId('shared-understanding-info-long').textContent).toBe(LISTENING_GAME_UI.sharedInfoLong);
    expect(screen.getByRole('button', { name: 'Less' })).toBeTruthy();
  });

  it('a watcher reads "their"', async () => {
    card('watcher');
    fireEvent.click(screen.getByRole('button', { name: LISTENING_GAME_UI.sharedInfoLabel }));
    expect((await screen.findByTestId('shared-understanding-info-sheet')).textContent).toContain('The lower of their two numbers. Understanding is only shared as far as they both believe it.');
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
  beforeEach(() => { h.phase = 'capturing'; h.toastError.mockReset(); });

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
});
