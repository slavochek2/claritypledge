/**
 * @file visibility-line.tsx
 * @description P610: Reusable visibility indicator banner.
 * Matches the inline banner styling from story-detail-page AddPointForm.
 */

import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { Lock, Globe } from 'lucide-react';
import type { ContentVisibility } from '@/app/types';

interface VisibilityLineProps {
  visibility: ContentVisibility;
  /** Contextual hint, e.g. "Matches point visibility" */
  source?: string;
}

export function VisibilityLine({ visibility, source }: VisibilityLineProps) {
  useLanguage();
  const isPrivate = visibility === 'private';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-lg p-2.5 text-sm flex items-center gap-2 border ${
        isPrivate
          ? 'bg-muted border-border'
          : 'bg-background border-border'
      }`}
    >
      {isPrivate ? (
        <Lock className="w-4 h-4 text-muted-foreground flex-shrink-0" />
      ) : (
        <Globe className="w-4 h-4 text-muted-foreground flex-shrink-0" />
      )}
      <span className="text-foreground">
        {isPrivate
          ? t`Only people you share with can see this.`
          : t`This will be public — visible on your profile`}
        {source && (
          <span className="text-muted-foreground">
            {' '}&middot; {source}
          </span>
        )}
      </span>
    </div>
  );
}
