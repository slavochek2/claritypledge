/**
 * @file p1927-questions-form-words.test.ts
 * @description P1927: the questions forms' title and button (mastermind, meeting and hike share one helper). Someone already on
 * the waiting list who reopens the form changes their answers; it must not say "Join the waiting list" a second time.
 */
import { describe, expect, it } from 'vitest';
import {
  CONTINUE_LABEL, WAITLIST_BUTTON, WAITLIST_CHANGE_ANSWERS, WAITLIST_SAVE_ANSWERS, WAITLIST_TITLE, questionsFormWords,
} from '@/app/prototypes/events/components/registration-copy';

const base = { waitlist: false, listed: false, busy: false, signedIn: true, registerTitle: 'Reserve a seat' };

describe('P1927 questionsFormWords', () => {
  it('registering: the form title on both', () => {
    expect(questionsFormWords(base)).toEqual({ title: 'Reserve a seat', button: 'Reserve a seat' });
    expect(questionsFormWords({ ...base, busy: true }).button).toBe('Registering...');
  });
  it('joining the waiting list', () => {
    expect(questionsFormWords({ ...base, waitlist: true })).toEqual({ title: WAITLIST_TITLE, button: WAITLIST_BUTTON });
    expect(questionsFormWords({ ...base, waitlist: true, busy: true }).button).toBe('Joining...');
  });
  it('already listed: the form changes the answers', () => {
    expect(questionsFormWords({ ...base, waitlist: true, listed: true })).toEqual({ title: WAITLIST_CHANGE_ANSWERS, button: WAITLIST_SAVE_ANSWERS });
    expect(questionsFormWords({ ...base, waitlist: true, listed: true, busy: true }).button).toBe('Saving...');
  });
  it('listed, but a place is free (the limit was raised): the form registers', () => {
    expect(questionsFormWords({ ...base, listed: true })).toEqual({ title: 'Reserve a seat', button: 'Reserve a seat' });
  });
  it('signed out, every mode ends in Continue', () => {
    for (const o of [base, { ...base, waitlist: true }, { ...base, waitlist: true, listed: true }]) {
      expect(questionsFormWords({ ...o, signedIn: false }).button).toBe(CONTINUE_LABEL);
    }
  });
});
