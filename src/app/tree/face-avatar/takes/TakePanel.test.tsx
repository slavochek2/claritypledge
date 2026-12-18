import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TakePanel, TakePrompts } from './TakePanel';
import { TAKES, planOf, type TakeId } from './take-plan';
import type { TakeRecorder, TakeState } from './use-take-recorder';

afterEach(cleanup);

function recorder(over: Partial<Omit<TakeRecorder, 'state'>> & { state?: Partial<TakeState> } = {}): TakeRecorder {
  const { state, ...rest } = over;
  return {
    state: { status: 'idle', takeId: null, reason: '', fileName: '', ...state },
    view: { status: 'idle', index: 0, phase: 'read', remainingMs: 0 },
    prompts: [], saved: [], record: vi.fn(() => Promise.resolve()), stop: vi.fn(), saveAgain: vi.fn(),
    ...rest,
  };
}

describe('TakePanel idle', () => {
  it('lists the five takes in order with their lengths', () => {
    render(<TakePanel take={recorder()} onClose={vi.fn()} />);
    const rows = screen.getAllByRole('button', { pressed: false }).concat(screen.getAllByRole('button', { pressed: true }));
    const labels = TAKES.map((t) => t.label);
    const found = labels.map((l) => rows.findIndex((r) => r.textContent?.startsWith(l)));
    expect(found.every((i) => i >= 0)).toBe(true);
    expect(screen.getByText('27 s')).toBeTruthy();
    expect(screen.getAllByText('2 min 52 s').length).toBe(2);
    expect(screen.getAllByText('49 s').length).toBe(2);
    expect(screen.getByText(/For testing only\. Each take is saved as a file on this device when you press Record\. Nothing is sent, and there is no sound in it\./)).toBeTruthy();
  });

  it('selects the first take not yet saved, and a tapped row', () => {
    const take = recorder({ saved: ['pull-faces', 'take-1'] });
    render(<TakePanel take={take} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Record: Take 2' }));
    expect(take.record).toHaveBeenCalledWith('take-2');
    fireEvent.click(screen.getByRole('button', { name: /^Dim light/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Record: Dim light' }));
    expect(take.record).toHaveBeenLastCalledWith('dim-light');
  });

  it('marks saved takes and has exactly one filled button', () => {
    render(<TakePanel take={recorder({ saved: ['take-1'] })} onClose={vi.fn()} />);
    expect(screen.getByText(/2 min 52 s · saved/)).toBeTruthy();
    const filled = screen.getAllByRole('button').filter((b) => b.className.includes('bg-primary') || b.textContent?.startsWith('Record:'));
    expect(filled).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Close' }).className).not.toContain('bg-primary ');
  });
});

describe('TakePanel after a take', () => {
  it('saved: names the file, offers Save again, and the next take as the primary button', () => {
    const take = recorder({ saved: ['pull-faces'], state: { status: 'saved', takeId: 'pull-faces', fileName: 'pull-faces-1.facetake' } });
    render(<TakePanel take={take} onClose={vi.fn()} />);
    expect(screen.getByText('Saved as pull-faces-1.facetake.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save again' }));
    expect(take.saveAgain).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Record: Take 1' })).toBeTruthy();
  });

  it.each(['cut', 'failed'] as const)('%s: shows the reason and Record again', (status) => {
    const take = recorder({ state: { status, takeId: 'take-1', reason: 'Reason text. Nothing was saved.' } });
    render(<TakePanel take={take} onClose={vi.fn()} />);
    expect(screen.getByText('Reason text. Nothing was saved.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^Record: / })).toBeTruthy();
  });

  it.each(['preparing', 'recording'] as const)('while %s only Stop is offered', (status) => {
    const take = recorder({ state: { status, takeId: 'pull-faces' } });
    render(<TakePanel take={take} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(take.stop).toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^Record/ })).toBeNull();
  });
});

function running(id: TakeId, index: number, phase: 'read' | 'hold') {
  const prompts = planOf(id)?.prompts ?? [];
  return recorder({ prompts, state: { status: 'recording', takeId: id }, view: { status: 'running', index, phase, remainingMs: 1500 } });
}

describe('TakePrompts', () => {
  it('during the read phase shows the number, "Relax" and what comes next', () => {
    render(<TakePrompts take={running('pull-faces', 2, 'read')} />);
    expect(screen.getByText('3 of 9')).toBeTruthy();
    expect(screen.getByText('Relax')).toBeTruthy();
    expect(screen.getByText('Next: Brows down!')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('during the hold shows "now", the instruction and the arrow to the person\'s own side', () => {
    const { rerender } = render(<TakePrompts take={running('pull-faces', 4, 'hold')} />);
    expect(screen.getByText('now')).toBeTruthy();
    expect(screen.getByText('Squeeze your left eye as hard as you can')).toBeTruthy();
    expect(screen.getByText('←')).toBeTruthy();
    rerender(<TakePrompts take={running('pull-faces', 5, 'hold')} />);
    expect(screen.getByText('→')).toBeTruthy();
    expect(screen.queryByText('←')).toBeNull();
    rerender(<TakePrompts take={running('pull-faces', 2, 'hold')} />);
    expect(screen.queryByText('→')).toBeNull();
  });

  it('says the camera is getting ready while preparing, and shows nothing when idle', () => {
    const { container, rerender } = render(<TakePrompts take={recorder({ state: { status: 'preparing', takeId: 'pull-faces' } })} />);
    expect(screen.getByText('Getting the camera ready…')).toBeTruthy();
    rerender(<TakePrompts take={recorder()} />);
    expect(container.textContent).toBe('');
  });
});
