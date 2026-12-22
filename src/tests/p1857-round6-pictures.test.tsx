/**
 * P1857 round 6: D86 (the two role cards of a pair are one size, no empty strip), D87 (a phone's pictures during a round
 * carry less) and the small own picture's "Undecided" fitting whole.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CallTileView } from '@/app/components/calls/call-tile';
import { fitPair, sharedRoom, wrapLine, LARGEST, SMALLEST, type FitText, type WidthOf } from '@/app/components/calls/role-card-fit';
import type { CallTileListeningProps } from '@/app/components/calls/call-stage-listening';

afterEach(cleanup);

const widthOf: WidthOf = (text, kind) => text.length * (kind === 'role' ? 0.68 : 0.5);
const SHORT: FitText = { role: 'LISTENER', job: ['Explain back what they mean.', 'Ask open questions.'] };
const LONG: FitText = { role: 'SPEAKER', job: ["Share what's missing.", 'Ask questions to test understanding.'] };
const ROOM = { width: 640, height: 360 };

describe('D86: one size for the pair', () => {
  it('two texts of very different length give one width and one height', () => {
    const odd: FitText = { role: 'SPEAKER', job: ['A.', 'This sentence is a good deal longer than the other card has to say at all.'] };
    const fit = fitPair([SHORT, odd], ROOM, widthOf);
    expect(fit.roleOnly).toBe(false);
    expect(fit.lines).toHaveLength(2);
    expect(fit.width).toBeGreaterThan(0);
    expect(fit.height).toBeGreaterThan(0);
  });

  it('no card has an empty strip over 1.5 em beside its longest line', () => {
    const fit = fitPair([SHORT, LONG], ROOM, widthOf);
    expect(fit.strip).toBeLessThanOrEqual(1.5 * fit.size);
  });

  it('stays inside 56% of the width, a third of the height and 12 to 20 px', () => {
    const fit = fitPair([SHORT, LONG], ROOM, widthOf);
    expect(fit.width).toBeLessThanOrEqual(Math.floor(ROOM.width * 0.56));
    expect(fit.height).toBeLessThanOrEqual(Math.floor(ROOM.height * 0.33));
    expect(fit.size).toBeGreaterThanOrEqual(SMALLEST);
    expect(fit.size).toBeLessThanOrEqual(LARGEST);
  });

  it("uses the smaller of two pictures' rooms, so a narrow camera gives both cards its limits", () => {
    const room = sharedRoom([{ width: 640, height: 360 }, { width: 360, height: 640 }]);
    expect(room).toEqual({ width: 360, height: 360 });
    const fit = fitPair([SHORT, LONG], room, widthOf);
    expect(fit.width).toBeLessThanOrEqual(Math.floor(360 * 0.56));
    expect(fit.height).toBeLessThanOrEqual(Math.floor(360 * 0.33));
  });

  it('shows the job on both cards or on neither', () => {
    const tight = fitPair([SHORT, LONG], { width: 300, height: 100 }, widthOf);
    expect(tight.roleOnly).toBe(true);
    expect(tight.lines.every((l) => l.length === 0)).toBe(true);
    const roomy = fitPair([SHORT, LONG], ROOM, widthOf);
    expect(roomy.roleOnly).toBe(false);
    expect(roomy.lines.every((l) => l.length > 0)).toBe(true);
  });

  it('every line fits the width and the words read unchanged', () => {
    const fit = fitPair([SHORT, LONG], ROOM, widthOf);
    [SHORT, LONG].forEach((t, i) => {
      expect(fit.lines[i]!.map((p) => p.join(' '))).toEqual(t.job);
      for (const p of fit.lines[i]!) for (const l of p) expect(widthOf(l, 'job') * fit.size).toBeLessThanOrEqual(fit.width - 16);
    });
  });

  it('a word wider than the width cannot be wrapped', () => {
    expect(wrapLine('abcdefghij', 3, 10, widthOf)).toBeNull();
  });
});

const tile = (over: Record<string, unknown> = {}) => ({ identity: 'u1', name: 'Ada Lovelace', isLocal: true, isSpeaking: false, micMuted: true, video: null, quality: 'excellent', ...over }) as never;
const marks = (over: Partial<CallTileListeningProps> = {}): CallTileListeningProps => ({ optedIn: true, optIn: 'in', isSelf: false, cardSide: null, isRinging: false, onReviewPrinciple: null, notice: null, ...over });
const show = (t: unknown, l: CallTileListeningProps, duringRound: boolean, extra: Record<string, unknown> = {}) =>
  render(<CallTileView tile={t as never} speakingLabel="Speaking" mutedLabel="Muted" listening={l} duringRound={duringRound} {...extra} />);

describe("D87: a phone's pictures during a round", () => {
  it('your own name reads "You"; outside a round it is as before', () => {
    show(tile(), marks(), true);
    expect(screen.getByTestId('call-tile-name')).toHaveTextContent(LISTENING_GAME_UI.you);
    expect(screen.getByTestId('call-tile-name').parentElement).not.toHaveTextContent('(you)');
    cleanup();
    show(tile(), marks(), false);
    expect(screen.getByTestId('call-tile-name')).toHaveTextContent('Ada Lovelace');
  });

  it('another person keeps their name', () => {
    show(tile({ isLocal: false }), marks(), true);
    expect(screen.getByTestId('call-tile-name')).toHaveTextContent('Ada Lovelace');
  });

  it('the opt-in mark is the check alone during a round, with its word as the label; outside, the word stays', () => {
    show(tile(), marks(), true);
    const mark = screen.getByTestId('tile-opted-in');
    expect(mark).toHaveAttribute('aria-label', LISTENING_GAME_UI.optedInMark);
    expect(mark).not.toHaveTextContent(LISTENING_GAME_UI.optedInMark);
    cleanup();
    show(tile(), marks(), false);
    expect(screen.getByTestId('tile-opted-in')).toHaveTextContent(LISTENING_GAME_UI.optedInMark);
  });

  it('the bars show only while the connection is weak during a round, always outside one', () => {
    for (const [quality, during, expected] of [['excellent', true, 0], ['good', true, 0], ['poor', true, 1], ['lost', true, 1], ['excellent', false, 1]] as const) {
      show(tile({ quality }), marks(), during);
      expect(screen.queryAllByTestId('connection-bars')).toHaveLength(expected);
      cleanup();
    }
  });

  it('the muted icon stays during a round', () => {
    show(tile(), marks(), true);
    expect(screen.getByTestId('call-tile-muted')).toBeInTheDocument();
  });

  it('a person who has not opted in keeps their word, and your own keeps its button', () => {
    show(tile({ isLocal: false }), marks({ optedIn: false, optIn: 'undecided' }), true);
    expect(screen.getByTestId('tile-opt-in-word')).toHaveTextContent(LISTENING_GAME_UI.undecidedMark);
    cleanup();
    show(tile(), marks({ optedIn: false, optIn: 'undecided', isSelf: true, onReviewPrinciple: () => {} }), true);
    // Round 11, D121: your own reads "Undecided" too.
    expect(screen.getByTestId('tile-review-principle')).toHaveTextContent(LISTENING_GAME_UI.undecidedMark);
  });
});

describe('your own small picture', () => {
  it('D121: "Undecided" is a small word that fits the picture, at least 10 px', () => {
    show(tile(), marks({ optedIn: false, optIn: 'undecided', isSelf: true, onReviewPrinciple: () => {} }), false, { small: true });
    const word = screen.getByTestId('tile-review-principle').firstElementChild!;
    expect(word.className).toContain('text-[10px]');
    expect(word.className).not.toContain('text-xs');
    cleanup();
    show(tile(), marks({ optedIn: false, optIn: 'undecided', isSelf: true, onReviewPrinciple: () => {} }), false);
    expect(screen.getByTestId('tile-review-principle').firstElementChild!.className).toContain('text-xs');
  });
});
