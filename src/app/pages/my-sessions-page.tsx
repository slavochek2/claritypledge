/**
 * @file my-sessions-page.tsx
 * @description P405: /sessions — view past live session history.
 * P495: Added transcript row + transcript view (View 4).
 * View stack: list → session detail → round summary | transcript (all inline, no drawers).
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, XCircle, ChevronRight, Copy, Check, ExternalLink, RefreshCw, Loader2 } from 'lucide-react';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { useAuth } from '@/auth';
import { getUserSessions, type SessionSummary } from '@/app/data/sessions-service';
import { fetchRoundHistory, roundHistoryCursor, type RoundHistoryItem } from '@/app/data/round-history';
import { fetchRoomTranscript, fetchSessionTranscript, retryTranscription, type RoomTranscript } from '@/app/data/api';
import { analytics } from '@/lib/mixpanel';
import { SessionList } from '@/app/components/sessions/session-list';
import { PageFrame, PageHeader } from '@/app/components/layout/page-header';
import { RoundSummaryScreen } from '@/app/components/partners/round-summary-screen';
import type { SessionHistoryItem, SessionTranscript } from '@/app/types';
import { TranscriptSkeleton } from '@/app/pages/my-sessions-skeleton';
import { SectionWait } from '@/components/ui/section-wait';
import { useTranscript } from '@/app/pages/use-transcript';
import { TranscriptCopyControl } from '@/app/pages/transcript-copy-control';
import { useEscapeBack } from '@/app/pages/use-escape-back';
import { openFromList, previousView, viewTitle, type SessionView } from '@/app/pages/sessions-view';
import { useStateOverlay } from '@/app/pages/use-room-transcription-state';
import { RoomTranscriptView } from '@/app/pages/room-transcript-view';
import { FocusHeader } from '@/app/components/layout/focus-header';

// ─── View state ───────────────────────────────────────────────────────────────


// ─── Round row ────────────────────────────────────────────────────────────────

function RoundRow({ item, index, onClick }: { item: SessionHistoryItem; index: number; onClick?: () => void }) {
  useLanguage();
  const isSkipped = !!item.skipped;

  if (isSkipped || !onClick) {
    return (
      <li className={`flex items-start gap-3 py-3 px-4 ${isSkipped ? 'opacity-60' : ''}`}>
        {isSkipped
          ? <XCircle className="w-4 h-4 text-muted-foreground flex-shrink-0 mt-0.5" />
          : <CheckCircle2 className="w-4 h-4 text-primary flex-shrink-0 mt-0.5" />}
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-foreground leading-tight">
            {item.title || t`Round ${index + 1}`}
          </p>
          {isSkipped && <p className="text-xs text-muted-foreground mt-0.5"><Trans>Skipped</Trans></p>}
        </div>
      </li>
    );
  }

  return (
    <li>
      <button
        onClick={onClick}
        className="w-full flex items-start gap-3 py-3 px-4 hover:bg-muted/50 transition-colors text-left"
      >
        <CheckCircle2 className="w-4 h-4 text-primary flex-shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-foreground leading-tight">
            {item.title || t`Round ${index + 1}`}
          </p>
          {item.checkerRating !== undefined && item.responderRating !== undefined && (
            <p className="text-xs text-muted-foreground mt-0.5">
              <Trans>Checker: {item.checkerRating}, You: {item.responderRating}</Trans>
            </p>
          )}
        </div>
        <ChevronRight className="w-4 h-4 text-muted-foreground flex-shrink-0 mt-0.5" />
      </button>
    </li>
  );
}

// ─── Transcript Row (P495) ──────────────────────────────────────────────────

function TranscriptRow({
  session,
  onCopy,
  onOpen,
  onRetry,
}: {
  session: SessionSummary;
  onCopy: () => void;
  onOpen: () => void;
  onRetry: () => void;
}) {
  useLanguage();
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);

  // P578: Track transcript nudge shown when row is visible
  const hasTranscript = session.transcriptStatus === 'completed' || session.transcriptStatus === 'ready';
  const shouldShow = !session.isPrivate && session.transcriptStatus !== null;
  useEffect(() => {
    if (shouldShow) {
      analytics.track('transcript_nudge_shown', {
        session_id: session.id,
        has_transcript: hasTranscript,
      });
    }
  }, [shouldShow, session.id, hasTranscript]);

  // Don't show for private sessions or sessions with no transcription job
  if (session.isPrivate || session.transcriptStatus === null) return null;

  const handleCopy = async () => {
    onCopy();
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRetry = async () => {
    setRetrying(true);
    try {
      onRetry();
    } finally {
      setTimeout(() => setRetrying(false), 2000);
    }
  };

  // Processing/pending state
  if (session.transcriptStatus === 'processing' || session.transcriptStatus === 'pending') {
    return (
      <div
        className="flex items-center gap-3 py-3 px-4 border-b"
        aria-label={t`Session transcript, status: processing`}
        aria-busy="true"
      >
        <Loader2 className="w-4 h-4 text-muted-foreground animate-spin flex-shrink-0" />
        <span className="text-sm text-muted-foreground"><Trans>Transcribing your session...</Trans></span>
      </div>
    );
  }

  // Failed state
  if (session.transcriptStatus === 'failed') {
    return (
      <div
        className="flex items-center gap-3 py-3 px-4 border-b"
        aria-label={t`Session transcript, status: failed`}
      >
        <XCircle className="w-4 h-4 text-destructive flex-shrink-0" />
        <span className="text-sm text-destructive"><Trans>Transcript failed</Trans></span>
        <button
          onClick={handleRetry}
          disabled={retrying}
          className="ml-auto flex items-center gap-1 text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-2 py-1"
          aria-label={t`Retry transcription`}
        >
          <RefreshCw className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`} />
          <Trans>Retry</Trans>
        </button>
      </div>
    );
  }

  // Completed/ready state
  return (
    <div
      className="flex items-center gap-3 py-3 px-4 border-b"
      aria-label={t`Session transcript, status: ready`}
    >
      <CheckCircle2 className="w-4 h-4 text-primary flex-shrink-0" />
      <span className="text-sm font-medium text-foreground"><Trans>Transcript</Trans></span>
      <div className="ml-auto flex items-center gap-2">
        <button
          onClick={handleCopy}
          className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-2 py-1"
          aria-label={t`Copy transcript to clipboard`}
        >
          {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
          {copied ? t`Copied` : t`Copy`}
        </button>
        <button
          onClick={() => {
            analytics.track('transcript_nudge_clicked', { session_id: session.id });
            onOpen();
          }}
          className="flex items-center gap-1 text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-2 py-1"
          aria-label={t`Open full transcript`}
        >
          <ExternalLink className="w-3 h-3" />
          <Trans>Open</Trans>
        </button>
      </div>
      {/* aria-live region for copy feedback */}
      <div aria-live="polite" className="sr-only">
        {copied ? t`Transcript copied to clipboard` : ''}
      </div>
    </div>
  );
}

// ─── Transcript View (P495 — View 4) ────────────────────────────────────────

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatTranscriptForCopy(transcript: SessionTranscript): string {
  return transcript.segments
    .map((seg) => `${seg.speaker_label} [${formatTimestamp(seg.start_ms)}]: ${seg.text}`)
    .join('\n');
}

function formatRoomTranscriptForCopy(transcript: RoomTranscript): string {
  return transcript.segments
    .map((seg) => `${seg.speakerLabel} [${formatTimestamp(seg.startMs)}]: ${seg.text}`)
    .join('\n');
}

function TranscriptView({
  session,
  onBack,
}: {
  session: SessionSummary;
  onBack: () => void;
}) {
  return <SessionTranscriptView session={session} onBack={onBack} />;
}

function SessionTranscriptView({
  session,
  onBack,
}: {
  session: SessionSummary;
  onBack: () => void;
}) {
  useLanguage();
  const { transcript, loading, failed, retry } = useTranscript<SessionTranscript>(session.id, fetchSessionTranscript);
  useEscapeBack(onBack);

  if (loading) {
    return <SectionWait failed={failed} onRetry={retry}><TranscriptSkeleton /></SectionWait>;
  }

  if (!transcript || transcript.segments.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-sm text-muted-foreground"><Trans>No speech detected in this recording.</Trans></p>
      </div>
    );
  }

  return (
    <div>
      {/* Transcript header with copy button */}
      <TranscriptCopyControl
        getText={() => formatTranscriptForCopy(transcript)}
        errorLabel="[P495] Failed to copy transcript"
      />

      {/* Segments */}
      <div className="space-y-4">
        {transcript.segments.map((segment, i) => (
          <article
            key={i}
            aria-label={t`${segment.speaker_label} at ${formatTimestamp(segment.start_ms)}`}
            className="text-sm"
          >
            <div className="flex items-baseline gap-2 mb-0.5">
              <span className="font-semibold text-foreground">{segment.speaker_label}</span>
              <span className="text-xs text-muted-foreground">{formatTimestamp(segment.start_ms)}</span>
            </div>
            <p className="text-foreground/90 leading-relaxed">{segment.text}</p>
          </article>
        ))}
      </div>
    </div>
  );
}


// ─── Page ─────────────────────────────────────────────────────────────────────

export function MySessionsPage() {
  useLanguage();
  const navigate = useNavigate();
  const { user, isLoading, sessionChecked } = useAuth();

  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [rounds, setRounds] = useState<RoundHistoryItem[]>([]);
  const [hasMoreRounds, setHasMoreRounds] = useState(false);
  const [loadingMoreRounds, setLoadingMoreRounds] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [fetchState, setFetchState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [view, setView] = useState<SessionView>({ type: 'list' });
  const listSessions = useStateOverlay(sessions, view.type === 'list');

  useEffect(() => {
    if (!sessionChecked || isLoading) return;
    if (!user) {
      navigate('/login?redirect=/sessions', { replace: true });
    }
  }, [user, isLoading, sessionChecked, navigate]);

  const fetchSessions = useCallback(async () => {
    if (!user?.id) return;
    setFetchState('loading');
    try {
      // P1778: either read failing is the page's error state, never "no sessions".
      const [data, firstRounds] = await Promise.all([getUserSessions(user.id), fetchRoundHistory()]);
      setSessions(data);
      setRounds(firstRounds.items);
      setHasMoreRounds(firstRounds.hasMore);
      setLoadMoreFailed(false);
      setFetchState('idle');
    } catch (err) {
      console.error('[my-sessions-page] Failed to load sessions:', err);
      setFetchState('error');
    }
  }, [user?.id]);

  const loadMoreRounds = useCallback(async () => {
    const last = rounds[rounds.length - 1];
    if (!last) return;
    setLoadingMoreRounds(true);
    setLoadMoreFailed(false);
    try {
      const next = await fetchRoundHistory(roundHistoryCursor(last));
      setRounds((prev) => [...prev, ...next.items]);
      setHasMoreRounds(next.hasMore);
    } catch (err) {
      console.error('[my-sessions-page] Failed to load more rounds:', err);
      setLoadMoreFailed(true);
    } finally {
      setLoadingMoreRounds(false);
    }
  }, [rounds]);

  useEffect(() => {
    if (user?.id) fetchSessions();
  }, [user?.id, fetchSessions]);

  if (!sessionChecked || isLoading) {
    return <ClarityPageLoader />;
  }

  if (!user) return null;

  const goBack = () => setView(previousView(view));

  // Copy transcript from session detail — the room's transcript for a room session (P1307)
  const handleCopyTranscript = async (session: SessionSummary) => {
    try {
      if (session.roomId) {
        const transcript = await fetchRoomTranscript(session.roomId);
        if (transcript && transcript.segments.length > 0) {
          await navigator.clipboard.writeText(formatRoomTranscriptForCopy(transcript));
        }
        return;
      }
      const transcript = await fetchSessionTranscript(session.id);
      if (transcript && transcript.segments.length > 0) {
        const text = formatTranscriptForCopy(transcript);
        await navigator.clipboard.writeText(text);
      }
    } catch {
      console.error('[P495] Failed to copy transcript');
    }
  };

  const handleRetryTranscription = async (sessionId: string) => {
    try {
      await retryTranscription(sessionId);
      // Refresh sessions to update status
      fetchSessions();
    } catch {
      console.error('[P495] Failed to retry transcription');
    }
  };

  const isRoomTranscript = view.type === 'transcript' && !!view.session.roomId;
  const headerTitle = viewTitle(view);

  return (
    <main aria-label={t`Session History`}>
    <PageFrame size="reading" className="pb-24">
      {/* P1512: the list is a menu destination (no Back above the title); the detail views step
          back inside the page, so their in-flow Back leads the title row. */}
      {/* The detail views step back inside the page: the standard Back (the shell's), in-flow because the view stack is page state. */}
      {view.type !== 'list' && !isRoomTranscript && <FocusHeader onBack={goBack} />}
      {!isRoomTranscript && <PageHeader title={headerTitle} />}

      {view.type === 'list' && (
        <SessionList
          sessions={listSessions}
          isLoading={fetchState === 'loading'}
          isError={fetchState === 'error'}
          onRetry={fetchSessions}
          onSessionClick={(s) => setView(openFromList(s))}
          rounds={rounds}
          hasMoreRounds={hasMoreRounds}
          onLoadMoreRounds={loadMoreRounds}
          isLoadingMoreRounds={loadingMoreRounds}
          loadMoreRoundsFailed={loadMoreFailed}
        />
      )}

      {view.type === 'session' && (
        <div>
          {/* Transcript row — above rounds for prominence */}
          <TranscriptRow
            session={view.session}
            onCopy={() => handleCopyTranscript(view.session)}
            onOpen={() => setView({ type: 'transcript', session: view.session })}
            onRetry={() => handleRetryTranscription(view.session.id)}
          />

          {view.session.sessionHistory.length === 0 ? (
            <p className="text-sm text-muted-foreground px-4 py-3"><Trans>No round details available for this session.</Trans></p>
          ) : (
            <ul>
              {view.session.sessionHistory.map((item, i) => (
                <RoundRow
                  key={i}
                  item={item}
                  index={i}
                  onClick={item.skipped ? undefined : () => setView({ type: 'round', session: view.session, roundIndex: i })}
                />
              ))}
            </ul>
          )}
        </div>
      )}

      {view.type === 'round' && (
        <div className="flex justify-center">
          <RoundSummaryScreen
            item={view.session.sessionHistory[view.roundIndex]}
            storyData={view.session.sessionHistory[view.roundIndex]?.storyData}
            onBack={goBack}
            hideBack
          />
        </div>
      )}

      {view.type === 'transcript' && (isRoomTranscript && view.session.roomId ? (
        <RoomTranscriptView roomId={view.session.roomId} title={headerTitle} initialState={view.session.transcriptionState} onBack={goBack} />
      ) : (
        <TranscriptView session={view.session} onBack={goBack} />
      ))}
    </PageFrame>
    </main>
  );
}
