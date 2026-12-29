/**
 * @file gap-banner.tsx
 * @description P673: Extracted from live-mode-view.tsx gap-revealed phase.
 * Blue banner showing point gap badge + insight message.
 * Used by both /live and letter reading flows.
 */

import { plural } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { useLanguage } from '@/i18n/use-language';
interface GapBannerProps {
  gap: number;
  senderName: string;
  /** True when the sender believes the receiver understands less than they think */
  isOverconfident: boolean;
  /** When true, renders from the checker's (speaker's) perspective */
  isChecker?: boolean;
  className?: string;
}

export function GapBanner({ gap, senderName, isOverconfident, isChecker = false, className = '' }: GapBannerProps) {
  useLanguage();
  if (gap === 0) {
    // Calibrated — no gap
    const insightMessage = isChecker
      ? <><Trans>You believe {senderName} understands <span className="font-bold">exactly as much</span> as they think</Trans></>
      : <><Trans>{senderName} believes you understand <span className="font-bold">exactly as much</span> as you think</Trans></>;

    return (
      <div className={`border border-input bg-muted/50 rounded-lg px-4 py-3 ${className}`}>
        <div className="flex items-center justify-center gap-2 mb-1">
          <span className="bg-green-500 text-white text-xs font-semibold px-2 py-0.5 rounded-full"><Trans>Perfectly calibrated</Trans></span>
        </div>
        <p className="text-muted-foreground text-sm text-center">{insightMessage}</p>
      </div>
    );
  }

  const gapBadgeText = plural(gap, { one: '# point gap', other: '# points gap' });

  const insightMessage = isChecker
    ? isOverconfident
      ? <Trans>You think {senderName} understands <span className="font-bold">less</span> than they think</Trans>
      : <Trans>You think {senderName} understands <span className="font-bold">more</span> than they think</Trans>
    : isOverconfident
      ? <Trans>{senderName} thinks you understand <span className="font-bold">less</span> than you think</Trans>
      : <Trans>{senderName} thinks you understand <span className="font-bold">more</span> than you think</Trans>;

  return (
    <div className={`border border-blue-200 bg-blue-50 rounded-lg px-4 py-3 ${className}`}>
      <div className="flex items-center justify-center gap-2 mb-1">
        <span className="bg-blue-500 text-white text-xs font-semibold px-2 py-0.5 rounded-full">{gapBadgeText}</span>
      </div>
      <p className="text-blue-700 text-sm text-center">{insightMessage}</p>
    </div>
  );
}
