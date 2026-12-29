'use client';

import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';

interface LetterLiveOverlayProps {
  sessionCode: string;
}

export function LetterLiveOverlay({ sessionCode }: LetterLiveOverlayProps) {
  useLanguage();
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t`Clarity Live session`}
      className="fixed inset-0 z-[60] bg-white"
    >
      <iframe
        src={`/live/${encodeURIComponent(sessionCode)}`}
        className="w-full h-full border-0"
        title={t`Clarity Live session`}
        allow="microphone"
      />
    </div>
  );
}
