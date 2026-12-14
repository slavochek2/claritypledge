/** P1799 (founder 2026-12-14): the words of the Recording row and the names of saved files. */
import { describe, it, expect } from 'vitest';
import { fileNameFor, lengthText, recordingMeta, sizeText } from '@/app/pages/chat/call/recording-row-model';

describe('P1799 recording row words', () => {
  it('length', () => {
    expect([0, 45_000, 60_000, 12 * 60_000, 59.6 * 60_000, 65 * 60_000, 119.7 * 60_000].map(lengthText))
      .toEqual(['1 sec', '45 sec', '1 min', '12 min', '1 h', '1 h 5 min', '2 h']);
  });
  it('size', () => {
    expect([0, 400_000, 84_200_000, 999_600_000, 1_840_000_000].map(sizeText)).toEqual(['1 MB', '1 MB', '84 MB', '1.0 GB', '1.8 GB']);
  });
  it('date and length, no length while it still records', () => {
    const opts = { locale: 'en-GB', timeZone: 'UTC' };
    expect(recordingMeta({ startedAt: '2026-12-09T10:00:00Z', stoppedAt: '2026-12-09T10:05:00Z' }, opts)).toBe('9 Dec, 10:00 · 5 min');
    expect(recordingMeta({ startedAt: '2026-12-09T10:00:00Z', stoppedAt: null }, opts)).toBe('9 Dec, 10:00');
  });
  it('file names: the chat, the day, and the person of a separate video', () => {
    const at = new Date(2026, 11, 4, 9, 30).toISOString();
    expect(fileNameFor('Ann Lee', at)).toBe('Ann Lee 2026-12-04');
    expect(fileNameFor('Ann Lee', at, 'Bob')).toBe('Ann Lee 2026-12-04 Bob');
    expect(fileNameFor(undefined, at)).toBe('Call recording 2026-12-04');
  });
});
