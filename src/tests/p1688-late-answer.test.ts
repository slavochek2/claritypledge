/**
 * P1688: the two-network proof excuses the engine's late-answer note only when the page asked for its camera again.
 */
import { describe, expect, it } from 'vitest';
import { lateAnswersExcused } from '../../e2e/helpers/p1688-proof';

const late = 'missing track resolver for 657c38c3 {room: test-chat-x}';
const other = 'NegotiationError: negotiation timed out';

describe('lateAnswersExcused', () => {
  it('sets one late answer aside when the camera was asked for twice', () => {
    expect(lateAnswersExcused([late], 2)).toEqual({ counted: [], excused: [late] });
  });
  it('counts the late answer when the camera was asked for once', () => {
    expect(lateAnswersExcused([late], 1)).toEqual({ counted: [late], excused: [] });
  });
  it('counts it when the number of camera requests could not be read', () => {
    expect(lateAnswersExcused([late], null)).toEqual({ counted: [late], excused: [] });
  });
  it('counts every late answer when there are more of them than extra requests', () => {
    expect(lateAnswersExcused([late, late], 2)).toEqual({ counted: [late, late], excused: [] });
  });
  it('always counts any other error, alongside an excused late answer', () => {
    expect(lateAnswersExcused([other, late], 2)).toEqual({ counted: [other], excused: [late] });
  });
  it('counts a note that only mentions the words later in the line', () => {
    const quoted = `pageerror: x (missing track resolver for 1)`;
    expect(lateAnswersExcused([quoted], 3)).toEqual({ counted: [quoted], excused: [] });
  });
  it('counts a note that carries a second line', () => {
    const joined = `${late}\nUncaught TypeError: boom`;
    expect(lateAnswersExcused([joined], 2)).toEqual({ counted: [joined], excused: [] });
  });
  it('counts the late answer for a count that is zero or not a whole number', () => {
    expect(lateAnswersExcused([late], 0)).toEqual({ counted: [late], excused: [] });
    expect(lateAnswersExcused([late], Number.NaN)).toEqual({ counted: [late], excused: [] });
    expect(lateAnswersExcused([late], 2.5)).toEqual({ counted: [late], excused: [] });
  });
  it('leaves a clean run clean', () => {
    expect(lateAnswersExcused([], 2)).toEqual({ counted: [], excused: [] });
  });
});
