/**
 * @file EventRoomRosterWait.tsx
 * @description P1586 §4: what the room roster card shows while it has no rows. The card is
 * already drawn, so this is the section look (skeleton rows), never the page loader.
 *
 * P1114: the roster never shows an error state or an empty wall. A failed first read is a quiet
 * readable line, with the next poll as the retry; a loaded-but-empty roster is a readable line too.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Skeleton } from '@/components/ui/skeleton';
import type { RosterStatus } from '@/app/data/event-room-service';

const SKELETON_ROWS = 3;

export function RosterWait({ status }: { status: RosterStatus }) {
  useLanguage();
  if (status === 'pending') {
    return (
      <div
        data-testid="room-roster-skeleton"
        role="status"
        aria-label={t`Loading who is here`}
        className="space-y-4"
      >
        {Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <Skeleton className="h-8 w-8 flex-shrink-0 rounded-full" />
            <Skeleton className="h-4 w-32" />
          </div>
        ))}
      </div>
    );
  }
  if (status === 'failed') {
    return (
      // [FOUNDER DECISION: room roster unavailable copy is a placeholder.]
      <p data-testid="room-roster-unavailable" className="text-sm text-muted-foreground">
        <Trans>Who is here will show in a moment.</Trans>
      </p>
    );
  }
  return (
    // Founder decision (P1562): a successful read with no members at all.
    <p data-testid="room-roster-empty" className="text-sm text-muted-foreground">
      <Trans>Nobody is here yet.</Trans>
    </p>
  );
}
