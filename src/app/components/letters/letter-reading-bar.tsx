/**
 * @file letter-reading-bar.tsx
 * @description The letter's fixed progress bar and its spacer, with the receiver's Report menu (P1763) at the right end.
 *
 * P848: position:fixed (not sticky) because [data-letter-scroll] (overflow-y-auto from P777) is not always the
 * actually scrolling element: outer min-h-[100dvh] lets the page grow past the viewport and the WINDOW scrolls.
 * P852: at top-0 (the brand nav is suppressed on letter routes). Browser back is the exit; no in-bar Leave button.
 * P956: pt-[env(safe-area-inset-top)] keeps it below the iOS status bar (viewport-fit=cover); 0 elsewhere.
 */
import type { ComponentProps } from 'react';
import { LetterProgressBar } from '@/app/components/letters/letter-progress-bar';
import { LetterReportMenu } from '@/app/components/letters/letter-report-menu';
import type { LetterReportTarget } from '@/app/components/letters/letter-report-target';

export function LetterReadingBar({
  report,
  ...progress
}: ComponentProps<typeof LetterProgressBar> & { report?: LetterReportTarget }) {
  return (
    <>
      <div className="fixed top-0 left-0 right-0 z-40 bg-background pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] border-b border-foreground/5">
        <div className="max-w-2xl mx-auto w-full px-4 flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <LetterProgressBar {...progress} />
          </div>
          {report && <LetterReportMenu report={report} className="-my-3 -mr-3" />}
        </div>
      </div>
      {/* Spacer reserves the fixed bar's vertical footprint:
          py-3 (24px) + items-center row (max of text-sm label 20px, h-2.5 bar 10px = 20px)
          + border-b (1px) = 45px. h-14 (56px) for safety + breathing room below the bar. */}
      <div className="h-14" aria-hidden />
    </>
  );
}
