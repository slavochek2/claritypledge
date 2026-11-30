/**
 * P1711 D2, review round 19 (Codex 10): pressing Call while the composer records (a voice note or dictation) stops that
 * recording first, the same way hiding the tab does. Both composer recorders share useCancelWhenHidden; nothing tested
 * its call-start half. Controls: no recording in progress is left alone, and after unmount nothing is cancelled.
 */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderHook } from '@testing-library/react';
import { useCancelWhenHidden } from '@/hooks/mic-lifecycle';
import { announceCallStarting } from '@/lib/audio/mic-owner';

function mount(phase: string) {
  const phaseRef = { current: phase };
  const cancel = vi.fn();
  const view = renderHook(() => useCancelWhenHidden(phaseRef, cancel));
  return { phaseRef, cancel, view };
}

describe('P1711 a call starting stops a composer recording', () => {
  it.each(['starting', 'recording'])('a recording %s is cancelled once when a call starts', (phase) => {
    const { cancel } = mount(phase);
    announceCallStarting();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('control: no recording in progress is left alone', () => {
    const { cancel } = mount('idle');
    announceCallStarting();
    expect(cancel).not.toHaveBeenCalled();
  });

  it('the phase is read when the call starts, not when the hook mounted', () => {
    const { phaseRef, cancel } = mount('idle');
    phaseRef.current = 'recording';
    announceCallStarting();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('control: after unmount a call start cancels nothing', () => {
    const { cancel, view } = mount('recording');
    view.unmount();
    announceCallStarting();
    expect(cancel).not.toHaveBeenCalled();
  });

  // Both composer recorders are wired to it (a recorder that dropped the call would pass every case above).
  it.each(['src/hooks/use-voice-note.ts', 'src/hooks/use-dictation.ts'])('%s uses it with its phase and cancel', (file) => {
    expect(readFileSync(file, 'utf8')).toMatch(/useCancelWhenHidden\(phaseRef, cancel\)/);
  });
});
