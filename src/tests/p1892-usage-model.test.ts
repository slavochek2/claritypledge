/**
 * @file p1892-usage-model.test.ts
 * @description P1892: what the hours notices and the Usage page say and offer. Pure.
 */
import { describe, expect, it } from 'vitest';
import type { MyPlan } from '@/app/data/plan-service';
import {
  hoursLeftMessage, hoursText, hoursUsedMessage, limitNotice, mirrorLevel, renewsOn, upgradeHelps, usageSummary, usedPercent,
} from '@/app/components/plans/plan-usage-model';

const plan = (over: Partial<MyPlan> = {}): MyPlan => ({
  plan: 'free', enforced: true, mirror_used: 0, mirror_limit: 50, mirror_unlimited: false,
  meeting_minutes_used: 0, meeting_minutes_limit: 300, meeting_unlimited: false, renews_at: '2027-01-01T00:00:00Z',
  call_minutes_limit: 45, people_per_call_limit: 2, ...over,
});
const DECEMBER = new Date('2026-12-14T12:00:00Z');

describe('hoursText', () => {
  it.each([
    [0, '0 minutes'], [1, '1 minute'], [45, '45 minutes'], [59, '59 minutes'], [60, '1 hour'], [61, '1 hour 1 minute'],
    [80, '1 hour 20 minutes'], [90.9, '1 hour 30 minutes'], [120, '2 hours'], [300, '5 hours'], [1800, '30 hours'],
  ])('%s minutes reads "%s"', (minutes, text) => {
    expect(hoursText(minutes)).toBe(text);
  });
});

describe('the host refused a new meeting', () => {
  it('Free: the number from the server and the renewal date, in December the next January', () => {
    expect(hoursUsedMessage(plan(), DECEMBER)).toBe("You've used this month's 5 hours of meetings. They renew on January 1.");
  });
  it('Premium: 30 hours', () => {
    expect(hoursUsedMessage(plan({ plan: 'premium', meeting_minutes_limit: 1800 }), DECEMBER))
      .toBe("You've used this month's 30 hours of meetings. They renew on January 1.");
  });
  it("the day is the server's, not the device clock's", () => {
    expect(hoursUsedMessage(plan({ renews_at: '2027-02-01T00:00:00Z' }), DECEMBER)).toContain('They renew on February 1.');
    expect(renewsOn(plan({ renews_at: null }), DECEMBER)).toBe('January 1');
    expect(renewsOn(plan({ renews_at: 'soon' }), DECEMBER)).toBe('January 1');
  });
  it('an older server that sends no limit: no number, never NaN', () => {
    expect(hoursUsedMessage(plan({ meeting_minutes_limit: undefined as never }), DECEMBER)).toBe("You've used this month's meeting hours. They renew on January 1.");
  });
  it('without the plan it names no number', () => {
    expect(hoursUsedMessage(null, DECEMBER)).toBe("You've used this month's meeting hours. They renew on January 1.");
  });
});

describe('the host who joins with little left', () => {
  const tail = ' left this month. You can finish this call even if it runs longer.';
  it.each([
    [1, 'About 1 minute'], [30, 'About 30 minutes'], [119, 'About 119 minutes'], [120, 'About 2 hours'], [179, 'About 2 hours'], [180, 'About 3 hours'],
  ])('%i minutes reads "%s"', (minutes, lead) => {
    expect(hoursLeftMessage(minutes)).toBe(`${lead}${tail}`);
  });
  it('nothing left says the hours are used up, and that the call can be finished', () => {
    expect(hoursLeftMessage(0)).toBe("This month's meeting hours are used up. You can still finish this call.");
  });
});

describe('the Mirror on an account without its limit', () => {
  it('is never near or used up; the same numbers on a limited account are', () => {
    expect(mirrorLevel(plan({ mirror_used: 50, mirror_unlimited: true }))).toBe('ok');
    expect(mirrorLevel(plan({ mirror_used: 45, mirror_unlimited: true }))).toBe('ok');
    expect(mirrorLevel(plan({ mirror_used: 50 }))).toBe('used_up');
    expect(mirrorLevel(plan({ mirror_used: 45 }))).toBe('near');
  });
});

describe('upgradeHelps', () => {
  it.each([
    ['free', false, false, true, true],
    ['free', true, false, false, true],
    ['free', false, true, true, false],
    ['free', true, true, false, false],
    ['premium', false, false, false, false],
    ['premium', true, false, false, false],
    ['premium', false, true, false, false],
    ['premium', true, true, false, false],
  ] as const)('%s, meeting exempt %s, Mirror exempt %s: meetings %s, Mirror %s', (name, meeting, mirror, forMeeting, forMirror) => {
    const p = plan({ plan: name, meeting_unlimited: meeting, mirror_unlimited: mirror });
    expect(upgradeHelps(p, 'meeting')).toBe(forMeeting);
    expect(upgradeHelps(p, 'mirror')).toBe(forMirror);
  });
  it('an unknown plan is offered nothing', () => {
    expect(upgradeHelps(null, 'meeting')).toBe(false);
    expect(upgradeHelps(null, 'mirror')).toBe(false);
  });
  it('the Mirror refusal offers no upgrade to a Free account it would not change', () => {
    expect(limitNotice(plan({ mirror_unlimited: true }), DECEMBER).offerUpgrade).toBe(false);
    expect(limitNotice(plan(), DECEMBER).offerUpgrade).toBe(true);
  });
});

describe('the menu\'s Usage row', () => {
  const at = { renews_at: '2027-01-01T00:00:00Z' };
  it('names the limit closest to its end, and when both renew', () => {
    expect(usageSummary(plan({ ...at, meeting_minutes_used: 290, meeting_minutes_limit: 300, mirror_used: 5, mirror_limit: 50 }), DECEMBER)).toBe('96% · resets Jan 1');
    expect(usageSummary(plan({ ...at, meeting_minutes_used: 0, meeting_minutes_limit: 300, mirror_used: 40, mirror_limit: 50 }), DECEMBER)).toBe('80% · resets Jan 1');
  });
  it('counts only the limits that apply to this account, and says nothing when none does', () => {
    const used = { ...at, meeting_minutes_used: 290, meeting_minutes_limit: 300, mirror_used: 5, mirror_limit: 50 };
    expect(usageSummary(plan({ ...used, meeting_unlimited: true }), DECEMBER)).toBe('10% · resets Jan 1');
    expect(usageSummary(plan({ ...used, meeting_unlimited: true, mirror_unlimited: true }), DECEMBER)).toBeNull();
  });
  it('reads 100% only once the limit is used up', () => {
    expect(usedPercent(299.9, 300)).toBe(99);
    expect(usedPercent(300, 300)).toBe(100);
    expect(usedPercent(345, 300)).toBe(100);
  });
  it('an exact share is that share: 29 of 50 is 58%', () => {
    for (let used = 0; used <= 50; used++) expect(usedPercent(used, 50)).toBe(used * 2);
  });
});
