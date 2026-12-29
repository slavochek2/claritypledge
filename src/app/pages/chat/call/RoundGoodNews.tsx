/**
 * @file RoundGoodNews.tsx
 * @description The 10/10 view of a round: the good news, the numbers and what it did for the badge (P1857, D9). Ending is
 * the next step here: the panel's End round, at its bottom edge, is the filled button meanwhile (D53).
 */
import { useLanguage } from '@/i18n/use-language';
import type { ReactNode } from 'react';
import { BadgeEarnedHeadline } from '@/app/components/partners/badge-earned-headline';
import { getFirstName } from '@/app/components/partners/utils';
import { profilePath } from '@/lib/profile-path';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { RoundBadgeOutcome } from './RoundBadgeOutcome';
import { useRoundBadge } from './use-round-badge';
import { LISTENING_GAME_UI } from './call-listening-copy';

export function RoundGoodNews({ round, viewerId, speakerName, listenerName, children }: {
  round: ListeningRound;
  viewerId: string;
  speakerName: string;
  listenerName: string;
  /** The numbers. */
  children: ReactNode;
}) {
  useLanguage();
  const isSpeaker = round.speakerId === viewerId;
  const listener = getFirstName(listenerName);
  // Nothing to read before the server says 10/10 (`verified10At`); read again when the Listener's agreement earned it.
  const { badge, refresh } = useRoundBadge(round.id, round.verified10At, round.badgeAgreedAt);
  return (
    <div className="flex shrink-0 flex-col gap-3 [@media(max-height:700px)]:gap-2" data-testid="listening-verified-10">
      <p role="status" data-testid="listening-good-news" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2.5 text-base font-semibold text-green-800">
        {isSpeaker ? LISTENING_GAME_UI.understoodYou(listener) : LISTENING_GAME_UI.youUnderstood(getFirstName(speakerName))}
      </p>
      {children}
      {badge?.earned === true && <BadgeEarnedHeadline count={badge.count} full={(badge.count ?? 0) >= 9} href={`${profilePath(round.listenerId)}/badge`} verifiedName={isSpeaker ? listener : undefined} />}
      <RoundBadgeOutcome badge={badge} isListener={viewerId === round.listenerId} listenerName={listener} viewerId={viewerId} onPositionSaved={refresh} />
    </div>
  );
}
