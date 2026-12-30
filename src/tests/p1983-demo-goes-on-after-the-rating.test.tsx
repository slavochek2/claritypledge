/**
 * @file p1983-demo-goes-on-after-the-rating.test.tsx
 * @description P1983: in the two-person demo, a speaker who gives a 10 can go on to the next step; below 10 the speaker
 * can accept or ask for another try, and both buttons do something. A finished level names the rating out of 10.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DemoLevelView } from '@/app/components/partners/demo-level-view';
import type { ClaritySession, DemoFlowState } from '@/app/types';

const session = { id: 's', code: 'ABC234', creatorName: 'Ann', joinerName: 'Bob', state: {}, demoStatus: 'in_progress' } as unknown as ClaritySession;
const rated: DemoFlowState = {
  currentLevel: 1, currentRound: 1, phase: 'rating', ideaText: 'An idea', ideaConfirmed: true, paraphraseText: 'In my words',
  paraphraseConfirmed: true, isAccepted: false, positionConfirmed: false, speakerRating: 10, listenerSelfRating: 8,
} as DemoFlowState;
const onUpdateState = vi.fn(async () => true);
const onSaveRound = vi.fn();

function show(state: Partial<DemoFlowState>, isCreator = true) {
  render(
    <DemoLevelView
      session={session} demoState={{ ...rated, ...state }} isCreator={isCreator} onUpdateState={onUpdateState}
      onSaveRound={onSaveRound} onNextLevel={vi.fn()} onDemoComplete={vi.fn()}
    />
  );
}

/** Level 1: which of the two is the speaker is the demo's own rule, so the screen says it. */
const speakerIsAnn = () => screen.queryByText("Ann's Rating") !== null;

beforeEach(() => { onUpdateState.mockClear(); onSaveRound.mockClear(); });

describe('P1983: after both have rated', () => {
  it('a 10 can be accepted, and the round goes on and is saved once', async () => {
    show({});
    expect(speakerIsAnn()).toBe(true);
    expect(screen.getByText('Perfect understanding achieved!')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Let them try again' })).not.toBeInTheDocument();
    expect(onUpdateState).not.toHaveBeenCalled(); // nothing moves on by itself, on either screen
    fireEvent.click(screen.getByRole('button', { name: 'Accept as Understood' }));
    fireEvent.click(screen.getByRole('button', { name: 'Accept as Understood' })); // a second press before the first has landed
    expect(onUpdateState).toHaveBeenCalledTimes(1);
    expect(onUpdateState).toHaveBeenCalledWith({ isAccepted: true, phase: 'position' });
    await waitFor(() => expect(onSaveRound).toHaveBeenCalledTimes(1));
  });

  it('below 10 there is one way to try again, and it starts the next round', () => {
    show({ speakerRating: 9 });
    expect(screen.queryByText('Perfect understanding achieved!')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Accept as Understood', 'Let them try again']);
    fireEvent.click(screen.getByRole('button', { name: 'Let them try again' }));
    expect(onUpdateState).toHaveBeenCalledWith(expect.objectContaining({ currentRound: 2, phase: 'paraphrase', speakerRating: undefined }));
  });

  it.each([9, 10])('at %i the listener waits and has nothing to press', (speakerRating) => {
    show({ speakerRating }, false);
    expect(screen.getByText('Waiting for Ann to decide...')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(onUpdateState).not.toHaveBeenCalled();
  });

  it('a finished level names the rating out of 10', () => {
    show({ phase: 'transition', isAccepted: true, speakerRating: 9 });
    expect(screen.getByText('Final rating: 9/10')).toBeInTheDocument();
  });
});
