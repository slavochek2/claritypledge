/**
 * @file MeetingLinkRow.tsx
 * @description P1748: the meeting link with its copy button (ready card, link dialog).
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { meetingUrl } from '@/app/data/meeting-service';
import { cn } from '@/lib/utils';
import { FOCUS_RING, HOVER } from '../chat-kit';
import { MEETING_COPY } from './meeting-copy';

export function MeetingLinkRow({ code }: { code: string }) {
  useLanguage();
  const url = meetingUrl(code);
  const copy = () => {
    void navigator.clipboard?.writeText(url).then(
      () => toast.success(MEETING_COPY.copied),
      () => toast.error(t`Couldn't copy. Select the link and copy it.`),
    );
  };
  return (
    <div className="flex min-h-11 items-center gap-1 rounded-lg border bg-muted pl-3 pr-1">
      <span className="min-w-0 flex-1 select-all truncate text-sm text-foreground" data-testid="meeting-link">{url}</span>
      <button type="button" aria-label={MEETING_COPY.copy} onClick={copy} className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-blue-700', HOVER, FOCUS_RING)}>
        <Copy className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  );
}
