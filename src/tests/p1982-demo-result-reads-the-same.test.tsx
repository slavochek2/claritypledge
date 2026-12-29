/**
 * @file p1982-demo-result-reads-the-same.test.tsx
 * @description P1982: once both people of the demo have rated, each number stands under its own person's name and the
 * verdict on the listener is the same one, on the speaker's screen and on the listener's.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RatingCard } from '@/app/components/partners/rating-card';

describe.each([
  [3, 8, 'Bob overestimated (-5)'],
  [8, 3, 'Bob underestimated (+5)'],
  [6, 7, 'Well calibrated!'],
])('P1982: the demo result, speaker %i and listener %i', (speaker, listener, verdict) => {
  it.each(['speaker', 'listener'] as const)('on the %s\'s screen', (role) => {
    render(
      <RatingCard
        role={role} ideaText="An idea" paraphraseText="In my words" speakerName="Ann" listenerName="Bob" roundNumber={1}
        onSubmitRating={vi.fn()} onAcceptUnderstanding={vi.fn()}
        myRating={role === 'speaker' ? speaker : listener}
        otherRating={role === 'speaker' ? listener : speaker}
      />
    );
    expect(screen.getByText("Ann's Rating").parentElement).toHaveTextContent(`Ann's Rating${speaker}/10`);
    expect(screen.getByText("Bob's Self-Assessment").parentElement).toHaveTextContent(`Bob's Self-Assessment${listener}/10`);
    expect(screen.getByText(verdict)).toBeInTheDocument();
  });
});
