/**
 * P1857 round 2, D33 (review round 1, Opus): what is read aloud on the call screen uses the label's words, what happens to
 * everyone first; a chat keeps its own live-session line.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LiveSessionAnnouncer } from '@/app/components/session/LiveSessionText';
import { transcribingEveryoneLine } from '@/app/pages/chat/call/call-screen-copy';

afterEach(cleanup);

describe('D33 words read aloud', () => {
  it('on the call screen: "Transcribing everyone · started by Anna"', () => {
    render(<LiveSessionAnnouncer name="Anna" line={transcribingEveryoneLine} />);
    expect(screen.getByTestId('live-session-announcer').textContent).toBe('Transcribing everyone · started by Anna');
  });

  it('in a chat, unchanged: "Anna is transcribing"', () => {
    render(<LiveSessionAnnouncer name="Anna" />);
    expect(screen.getByTestId('live-session-announcer').textContent).toBe('Anna is transcribing');
  });
});
