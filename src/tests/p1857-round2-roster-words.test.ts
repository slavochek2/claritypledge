/**
 * P1857 round 2 (review round 1, Opus): "Opt in to ask", the "Opt in" order line under Accept and the like wait until the
 * person's roster has loaded; someone who already said yes is not asked again while it loads.
 */
import { describe, expect, it } from 'vitest';
import { askedToOptIn } from '@/app/hooks/listening-partners';
import { askWord } from '@/app/components/calls/room/room-step';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

describe('opt-in words wait for the roster', () => {
  it('roster still loading: nobody is asked to opt in, and the ask reads as usual', () => {
    const loading = { selfOptedIn: false, rosterLoaded: false };
    expect(askedToOptIn(loading)).toBe(false);
    expect(askWord(!askedToOptIn(loading))).toBe(LISTENING_GAME_UI.pullUpToSpeak);
  });

  // P1857 D47: not opted in, the ask reads "Review principle" (it opens the principle first).
  it('roster loaded and not opted in: "Review principle"', () => {
    const notYet = { selfOptedIn: false, rosterLoaded: true };
    expect(askedToOptIn(notYet)).toBe(true);
    expect(askWord(!askedToOptIn(notYet))).toBe(LISTENING_GAME_UI.reviewPrinciple);
  });

  it('opted in: never asked', () => {
    expect(askedToOptIn({ selfOptedIn: true, rosterLoaded: true })).toBe(false);
  });
});
