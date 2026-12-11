import { describe, it, expect } from 'vitest';
import { getEventTimeDisplay } from './event-time-display';

// 07:00Z = 2:00 PM Bangkok (UTC+7), 8:00 AM Berlin (UTC+1)
const START = new Date('2026-12-12T07:00:00Z');
const END = new Date('2026-12-12T08:00:00Z');

describe('getEventTimeDisplay (P1833)', () => {
  it('online, Bangkok host viewed from Berlin: dual time', () => {
    const t = getEventTimeDisplay(START, { hostTz: 'Asia/Bangkok', isOnline: true, visitorTz: 'Europe/Berlin' });
    expect(t.timeStart).toBe('8:00 AM');
    expect(t.label).toBe('your time');
    expect(t.hostPart).toBe('(2:00 PM Bangkok, host time)');
    expect(t.dateShort).toBe('Dec 12');
  });

  it('detail range: visitor range, host start only', () => {
    const t = getEventTimeDisplay(START, { hostTz: 'Asia/Bangkok', isOnline: true, visitorTz: 'Europe/Berlin', end: END });
    expect(`${t.timeStart} - ${t.timeEnd} ${t.label} ${t.hostPart}`).toBe(
      '8:00 AM - 9:00 AM your time (2:00 PM Bangkok, host time)',
    );
  });

  it('host date differs from visitor date: host part carries weekday', () => {
    const at = new Date('2026-12-12T19:00:00Z'); // 2:00 AM Sun Dec 13 Bangkok, 11:00 AM Sat Dec 12 LA
    const t = getEventTimeDisplay(at, { hostTz: 'Asia/Bangkok', isOnline: true, visitorTz: 'America/Los_Angeles' });
    expect(t.hostPart).toBe('(2:00 AM Sun Bangkok, host time)');
  });

  it('same UTC offset, different IANA zone: one time, no host part', () => {
    const t = getEventTimeDisplay(START, { hostTz: 'Asia/Bangkok', isOnline: true, visitorTz: 'Asia/Saigon' });
    expect(t.hostPart).toBeNull();
    expect(t.timeStart).toBe('2:00 PM');
    expect(t.label).not.toContain('host time');
  });

  it('in-person: host zone, never a host part', () => {
    const t = getEventTimeDisplay(START, { hostTz: 'Asia/Bangkok', isOnline: false, visitorTz: 'Europe/Berlin' });
    expect(t.timeStart).toBe('2:00 PM');
    expect(t.hostPart).toBeNull();
    expect(t.label).toBe('UTC+7 Bangkok');
  });

  it.each([null, undefined, ''])('missing host tz (%s): visitor time only, no host part', (hostTz) => {
    const t = getEventTimeDisplay(START, { hostTz, isOnline: true, visitorTz: 'Europe/Berlin' });
    expect(t.hostPart).toBeNull();
    expect(t.timeStart).toBe('8:00 AM');
    expect(t.label).toBe('Berlin time');
  });
});
