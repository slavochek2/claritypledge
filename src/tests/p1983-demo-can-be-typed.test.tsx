/**
 * @file p1983-demo-can-be-typed.test.tsx
 * @description P1983: the demo's speak-or-type box takes typed words from the start, with and without speech recognition;
 * while it records, and after a recording, it works as before.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { TranscriptionInput } from '@/app/components/partners/transcription-input';

const speech = { isSupported: true, isListening: false, transcript: '' };
const startListening = vi.fn();
vi.mock('@/hooks/useSpeechToText', () => ({
  useSpeechToText: () => {
    const [transcript, setTranscript] = useState(speech.transcript);
    return {
      transcript, interimTranscript: '', isListening: speech.isListening, isSupported: speech.isSupported, error: null,
      startListening, stopListening: vi.fn(), resetTranscript: () => setTranscript(''), setTranscript,
    };
  },
}));

const onConfirm = vi.fn();
const show = () => render(<TranscriptionInput label="Your idea:" onConfirm={onConfirm} />);
beforeEach(() => { Object.assign(speech, { isSupported: true, isListening: false, transcript: '' }); onConfirm.mockClear(); startListening.mockClear(); });

describe('P1983: the speak-or-type box', () => {
  it.each([true, false])('takes typed words at once (speech recognition: %s)', (isSupported) => {
    speech.isSupported = isSupported;
    show();
    const box = screen.getByRole('textbox', { name: 'Your idea:' });
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeDisabled();
    fireEvent.change(box, { target: { value: 'M' } });
    fireEvent.change(box, { target: { value: 'My idea' } }); // the same field: it is not replaced after the first letter
    expect(box).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith('My idea');
  });

  it('does not take the focus, and so open a phone\'s keyboard, by itself', () => {
    show();
    expect(screen.getByRole('textbox')).not.toHaveFocus();
  });

  it('recording waits while there are typed words, and is there again when they are deleted', () => {
    show();
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'My' } });
    expect(screen.getByRole('button', { name: 'Record' })).toBeDisabled();
    fireEvent.change(box, { target: { value: ' ' } }); // a space left over is not a word
    fireEvent.click(screen.getByRole('button', { name: 'Record' }));
    expect(startListening).toHaveBeenCalledTimes(1);
  });

  it('shows no text field while it records', () => {
    speech.isListening = true;
    show();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
  });

  it('shows recorded words as text, to confirm as they are', () => {
    speech.transcript = 'Spoken words';
    show();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith('Spoken words');
  });

  it('recorded words can be edited, deleted and typed anew', () => {
    speech.transcript = 'Spoken words';
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const box = screen.getByRole('textbox');
    expect(box).toHaveValue('Spoken words');
    expect(box).toHaveFocus();
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.change(box, { target: { value: 'Typed words' } });
    expect(box).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done Editing' }));
    expect(screen.getByText('Typed words').tagName).toBe('P');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledWith('Typed words');
  });
});
