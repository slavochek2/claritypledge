/**
 * @file doc-privacy-banner.tsx
 * @description P551: Privacy/visibility banner for Clarity Doc detail page.
 * Shows gray for private docs, plain for public docs.
 */

import { Trans } from '@lingui/react/macro';
import { Lock, Globe } from 'lucide-react';
import type { ContentVisibility } from '@/app/types';

interface DocPrivacyBannerProps {
  visibility: ContentVisibility;
  /** Optional second line, e.g. "Stories added here inherit this visibility" */
  subtitle?: string;
}

export function DocPrivacyBanner({ visibility, subtitle }: DocPrivacyBannerProps) {
  const isPrivate = visibility === 'private';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`w-full px-4 py-2 flex flex-col items-center gap-1 text-sm border-b ${
        isPrivate
          ? 'bg-muted border-border'
          : 'bg-background border-border'
      }`}
    >
      <div className="flex items-center justify-center gap-2">
        {isPrivate ? (
          <>
            <Lock size={14} className="text-muted-foreground flex-shrink-0" />
            <span className="text-foreground font-medium"><Trans>PRIVATE</Trans></span>
            <span className="text-muted-foreground">
              <span className="hidden sm:inline"><Trans>&middot; Only people you share with can see this</Trans></span>
              <span className="sm:hidden"><Trans>&middot; Only people you share with can see this</Trans></span>
            </span>
          </>
        ) : (
          <>
            <Globe size={14} className="text-muted-foreground flex-shrink-0" />
            <span className="text-foreground font-medium"><Trans>PUBLIC</Trans></span>
            <span className="text-muted-foreground">
              <span className="hidden sm:inline"><Trans>&middot; Anyone with the link can see this Clarity Doc</Trans></span>
              <span className="sm:hidden"><Trans>&middot; Visible to anyone</Trans></span>
            </span>
          </>
        )}
      </div>
      {subtitle && (
        <span className="text-xs text-muted-foreground">
          {subtitle}
        </span>
      )}
    </div>
  );
}
