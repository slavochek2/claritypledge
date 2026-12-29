import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { plural, t } from '@lingui/core/macro';
import { Skeleton } from '@/components/ui/skeleton';
import { CheckCircle2, XCircle, ChevronRight, MicIcon } from 'lucide-react';
import type { SessionSummary } from '@/app/data/sessions-service';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import type { RoundHistoryItem } from '@/app/data/round-history';
import { TranscriptionSessionRow } from './transcription-session-row';
import { RoundHistoryRow } from './round-history-row';
import { formatGroupDate, formatRowTime, groupByDay } from './session-dates';

// ─── Merged history ───────────────────────────────────────────────────────────

type HistoryEntry =
  | { kind: 'session'; date: string; session: SessionSummary }
  | { kind: 'round'; date: string; round: RoundHistoryItem };

/** Sessions and listening rounds as one list, newest first (sessions first on an exact tie). */
function mergeHistory(sessions: SessionSummary[], rounds: RoundHistoryItem[]): HistoryEntry[] {
  const entries: HistoryEntry[] = [
    ...sessions.map((session): HistoryEntry => ({ kind: 'session', date: session.date, session })),
    ...rounds.map((round): HistoryEntry => ({ kind: 'round', date: round.date, round })),
  ];
  return entries.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────

function SessionSkeleton() {
  useLanguage();
  return (
    <ul aria-label={t`Loading sessions`} aria-busy="true" className="space-y-2">
      {[1, 2, 3].map((i) => (
        <li key={i} className="flex items-center gap-3 px-4 py-4 rounded-lg">
          <Skeleton className="w-8 h-8 rounded-full flex-shrink-0" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="h-4 w-12" />
        </li>
      ))}
    </ul>
  );
}

// ─── Empty state ──────────────────────────────────────────────────────────────

function EmptyState() {
  useLanguage();
  return (
    <div className="flex flex-col items-center justify-center py-16 px-4 text-center" aria-label={t`No past sessions`}>
      <MicIcon className="w-12 h-12 text-muted-foreground/40 mb-4" />
      <h2 className="text-lg font-medium text-foreground mb-2"><Trans>No sessions yet</Trans></h2>
      <p className="text-sm text-muted-foreground mb-6 max-w-xs">
        <Trans>Start your first session to see your history here.</Trans>
      </p>
      <Link
        to="/live"
        className="inline-flex items-center justify-center text-sm font-semibold h-10 px-6 rounded-md bg-blue-500 hover:bg-blue-700 text-white transition-colors gap-2"
      >
        <MicIcon className="w-4 h-4" />
        <Trans>Start a Clarity Session</Trans>
      </Link>
    </div>
  );
}

// ─── Error state ──────────────────────────────────────────────────────────────

function ErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center justify-center py-16 px-4 text-center">
      <XCircle className="w-10 h-10 text-destructive/60 mb-3" />
      <p className="text-sm text-foreground mb-3">
        <Trans>Couldn't load your sessions. Check your connection and try again.</Trans>
      </p>
      <button
        onClick={onRetry}
        className="text-sm font-medium text-primary hover:underline transition-colors"
      >
        <Trans>Try again</Trans>
      </button>
    </div>
  );
}

// ─── Session row ──────────────────────────────────────────────────────────────

interface SessionRowProps {
  session: SessionSummary;
  onClick: (session: SessionSummary) => void;
}

function SessionRow({ session, onClick }: SessionRowProps) {
  useLanguage();
  // P813: a session is "abandoned" when it has no completed rounds AND no
  // completed transcript. These are shown de-emphasized (not hidden) so the
  // history is an honest journal of what happened.
  const isAbandoned = session.roundCount === 0 && session.transcriptStatus !== 'completed';

  const roundsLabel = plural(session.roundCount, { one: '# round', other: '# rounds' });
  const partnerName = session.partnerName;
  const date = formatGroupDate(session.date);
  const label = isAbandoned
    ? t`Session with ${partnerName} on ${date} — no rounds completed`
    : plural(session.roundCount, {
        one: `Session with ${partnerName} on ${date} — # round`,
        other: `Session with ${partnerName} on ${date} — # rounds`,
      });

  return (
    <li>
      <button
        onClick={() => onClick(session)}
        className={`w-full flex items-center gap-3 px-4 py-4 min-h-[64px] rounded-lg hover:bg-muted/50 active:bg-muted transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2${isAbandoned ? ' opacity-60' : ''}`}
        aria-label={label}
      >
        <GravatarAvatar name={session.partnerName} size="sm" isPledger={false} />
        <div className="flex-1 min-w-0">
          <p className="font-medium text-foreground text-sm truncate">{session.partnerName}</p>
          <p className="text-xs text-muted-foreground">{formatRowTime(session.date)}</p>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          {isAbandoned ? (
            <span className="text-xs text-muted-foreground"><Trans>no rounds completed</Trans></span>
          ) : (
            <span className="flex items-center gap-1 text-sm font-medium text-foreground">
              <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
              {roundsLabel}
            </span>
          )}
          <ChevronRight className="w-4 h-4 text-muted-foreground ml-1" />
        </div>
      </button>
    </li>
  );
}

// ─── Public component ─────────────────────────────────────────────────────────

export interface SessionListProps {
  sessions: SessionSummary[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  onSessionClick: (session: SessionSummary) => void;
  /** P1778: the user's listening rounds, shown among the sessions by date. */
  rounds?: RoundHistoryItem[];
  hasMoreRounds?: boolean;
  onLoadMoreRounds?: () => void;
  isLoadingMoreRounds?: boolean;
  /** The last "Show more rounds" failed: say so inline, the rest of the list stays. */
  loadMoreRoundsFailed?: boolean;
}

function MoreRounds({ onLoadMore, isLoading, failed }: { onLoadMore?: () => void; isLoading: boolean; failed: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 pb-4">
      {failed && (
        <div role="alert" className="flex flex-col items-center gap-2">
          <p className="text-xs text-muted-foreground"><Trans>Couldn't load more rounds.</Trans></p>
          <Button type="button" variant="outline" className="min-h-10" disabled={isLoading} aria-busy={isLoading} onClick={onLoadMore}>
            <Trans>Try again</Trans>
          </Button>
        </div>
      )}
      {!failed && (
        <Button type="button" variant="outline" className="min-h-10" disabled={isLoading} aria-busy={isLoading} onClick={onLoadMore}>
          <Trans>Show more rounds</Trans>
        </Button>
      )}
    </div>
  );
}

export function SessionList({
  sessions, isLoading, isError, onRetry, onSessionClick,
  rounds = [], hasMoreRounds = false, onLoadMoreRounds, isLoadingMoreRounds = false, loadMoreRoundsFailed = false,
}: SessionListProps) {
  useLanguage();
  if (isLoading) return <SessionSkeleton />;
  if (isError) return <ErrorState onRetry={onRetry} />;
  if (sessions.length === 0 && rounds.length === 0) return <EmptyState />;

  const groups = groupByDay(mergeHistory(sessions, rounds));
  const loadedLabel = rounds.length === 0
    ? t`${sessions.length} sessions loaded`
    : t`${sessions.length} sessions and ${rounds.length} rounds loaded`;

  return (
    <div aria-live="polite" aria-label={loadedLabel}>
      {groups.map((group) => (
        <div key={group.label} className="mb-4">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide px-4 py-2">
            {group.label}
          </p>
          <ul>
            {group.items.map((entry) => {
              if (entry.kind === 'round') return <RoundHistoryRow key={`round-${entry.round.roundId}`} item={entry.round} />;
              const { session } = entry;
              return session.roomId
                ? <TranscriptionSessionRow key={session.id} session={session} time={formatRowTime(session.date)} dateLabel={formatGroupDate(session.date)} onClick={onSessionClick} />
                : <SessionRow key={session.id} session={session} onClick={onSessionClick} />;
            })}
          </ul>
        </div>
      ))}
      {(hasMoreRounds || loadMoreRoundsFailed) && (
        <MoreRounds onLoadMore={onLoadMoreRounds} isLoading={isLoadingMoreRounds} failed={loadMoreRoundsFailed} />
      )}
    </div>
  );
}
