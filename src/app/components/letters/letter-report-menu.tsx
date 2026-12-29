/**
 * @file letter-report-menu.tsx
 * @description P1763: the one small three-dots menu on a letter as its signed-in RECEIVER reads it. It holds
 * one item, Report, which opens the Report form for the letter (`clarity_letters.id`, not the delivery id).
 *
 * Shown only to a signed-in reader who is not the sender and, when there is a delivery, is its
 * receiver. Signed out: nothing. The callers mount it only on reading and completed screens, so loading,
 * error and expired screens never carry it.
 *
 * Like `CardMenu` (card-footer-controls.tsx), the chosen item runs once the menu has closed, so the dialog
 * does not overlap the menu's `<body>` bookkeeping, and focus returns to the dots when the form closes.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useRef, useState } from 'react';
import { Flag, MoreHorizontal } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAuth } from '@/auth';
import type { LetterReportTarget } from '@/app/components/letters/letter-report-target';
import { ReportDialog } from '@/app/components/report/report-dialog';
import { REPORT_MENU_LABEL } from '@/app/content/report-copy';

export interface LetterReportMenuProps {
  report: LetterReportTarget;
  className?: string;
}

/** 44px target, kept out of the host row's height with the caller's negative margin. */
const DOTS =
  'min-w-11 min-h-11 flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600';

export function LetterReportMenu({ report: { letter, delivery }, className = '' }: LetterReportMenuProps) {
  useLanguage();
  const { user } = useAuth();
  const [reportOpen, setReportOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const pendingRef = useRef(false);

  const isReceiver = !!user && user.id !== letter.sender_id && (!delivery || delivery.receiver_profile_id === user.id);
  if (!isReceiver) return null;

  return (
    <div className={`shrink-0 ${className}`}>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button ref={triggerRef} type="button" className={DOTS} aria-label={t`More actions for this letter`}>
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-40"
          onCloseAutoFocus={(e) => {
            if (!pendingRef.current) return;
            pendingRef.current = false;
            e.preventDefault();
            setReportOpen(true);
          }}
        >
          <DropdownMenuItem
            className="cursor-pointer"
            onSelect={() => {
              pendingRef.current = true;
            }}
          >
            <Flag aria-hidden="true" />
            {REPORT_MENU_LABEL}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {reportOpen && (
        <ReportDialog
          open
          onOpenChange={setReportOpen}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            triggerRef.current?.focus();
          }}
          kind="letter"
          itemId={letter.id}
        />
      )}
    </div>
  );
}
