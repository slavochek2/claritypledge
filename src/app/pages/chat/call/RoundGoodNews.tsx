/**
 * @file RoundGoodNews.tsx
 * @description The 10/10 view of a round: the good news, the numbers, what it did for the badge, and End round as the
 * filled button (P1857, D8 and D9). Ending is the next step here, so the button stays on screen while what is above it
 * scrolls, and the header shows none meanwhile. With no `onEnd` (a phone held sideways has no room) the header keeps it.
 */
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { BadgeEarnedHeadline } from '@/app/components/partners/badge-earned-headline';
import { getFirstName } from '@/app/components/partners/utils';
import { profilePath } from '@/lib/profile-path';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { RoundBadgeOutcome } from './RoundBadgeOutcome';
import { useRoundBadge } from './use-round-badge';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function RoundGoodNews({ round, viewerId, speakerName, listenerName, ending, onEnd, children }: {
  round: ListeningRound;
  viewerId: string;
  speakerName: string;
  listenerName: string;
  ending: boolean;
  onEnd?: () => void;
  /** The numbers. */
  children: ReactNode;
}) {
  const isSpeaker = round.speakerId === viewerId;
  const listener = getFirstName(listenerName);
  // Nothing to read before the server says 10/10 (`verified10At`); read again when the Listener's agreement earned it.
  const { badge, refresh } = useRoundBadge(round.id, round.verified10At, round.badgeAgreedAt);
  return (
    <div className="flex min-h-0 shrink flex-col gap-3 [@media(max-height:700px)]:gap-2" data-testid="listening-verified-10">
      <div className="flex min-h-0 shrink flex-col gap-3 overflow-y-auto [@media(max-height:700px)]:gap-2">
        <p role="status" data-testid="listening-good-news" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2.5 text-base font-semibold text-green-800">
          {isSpeaker ? LISTENING_GAME_UI.understoodYou(listener) : LISTENING_GAME_UI.youUnderstood(getFirstName(speakerName))}
        </p>
        {children}
        {badge?.earned === true && <BadgeEarnedHeadline count={badge.count} full={(badge.count ?? 0) >= 9} href={`${profilePath(round.listenerId)}/badge`} verifiedName={isSpeaker ? listener : undefined} />}
        <RoundBadgeOutcome badge={badge} isListener={viewerId === round.listenerId} listenerName={listener} viewerId={viewerId} onPositionSaved={refresh} />
      </div>
      {onEnd && (
        <Button type="button" className="h-11 w-full shrink-0 text-base" disabled={ending} onClick={onEnd} data-testid="listening-end-round-main">
          {LISTENING_GAME_UI.endRound}
        </Button>
      )}
    </div>
  );
}
