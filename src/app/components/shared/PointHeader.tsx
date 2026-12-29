import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Pin, Ear } from 'lucide-react';
import { PositionBadge } from './PositionBadge';
import { MobileTooltip } from './mobile-tooltip';
import { earTooltip } from '@/components/ui/ear-tooltip';
import type { Position } from './prototype-types';

interface PointHeaderProps {
  /** Position of the author/profile owner to display */
  authorPosition?: Position;
  /** Full name of the author for position badge */
  authorName?: string;
  /** Ear count (understanding credibility) */
  authorEarCount?: number;
  /** Compact mode for embedded use (QuotedPoint) */
  compact?: boolean;
  /** Show "Point" label (default true for full card, false for quoted) */
  showLabel?: boolean;
  /** Extra classes on the row — P1366's list card passes `flex-wrap` so the row wraps beside its `⋯`. */
  className?: string;
}

/**
 * Shared header for Point displays
 * Shows: [Pin] [Author Full Name] 🔊N [Agrees]
 * Position counts removed — buttons already show this info
 */
export function PointHeader({
  authorPosition,
  authorName,
  authorEarCount,
  compact = false,
  showLabel = false,
  className,
}: PointHeaderProps) {
  useLanguage();
  const iconSize = compact ? 10 : 12;
  const textClass = compact ? 'text-[11px]' : 'text-xs';

  return (
    <div className={className ? `flex items-center gap-1.5 ${className}` : 'flex items-center gap-1.5'}>
      {compact && <Pin size={iconSize} className="text-slate-400" />}
      {showLabel && <span className={`${textClass} text-gray-500`}><Trans>Point</Trans></span>}
      {authorPosition && (
        <>
          {showLabel && <span className={`${textClass} text-gray-400`}>·</span>}
          {/* Name */}
          {authorName && (
            <span className={`${textClass} text-gray-600`}>{authorName}</span>
          )}
          {/* Ear count - right after name */}
          {authorEarCount !== undefined && (
            <MobileTooltip content={earTooltip(authorEarCount, authorName || t`They`)}>
              <span className={`flex items-center gap-0.5 ${textClass} text-gray-600`}>
                <Ear size={iconSize} />
                {authorEarCount}
              </span>
            </MobileTooltip>
          )}
          {/* Position badge */}
          <PositionBadge position={authorPosition} />
        </>
      )}
    </div>
  );
}
