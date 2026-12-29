/**
 * @file video-summary-page.tsx
 * @description P1349: /video/:videoId — one neutral, AI-written summary of a whole source video,
 * all speakers. Linked from "Read video summary" under every player of that video.
 *
 * Order (founder, decided on the prototype): Back · title · channel + length · player (normal
 * flow, not pinned) · AI label · 3 key points · Summary + read time · Timestamps · Go back.
 * RLS serves confirmed rows only, so a draft or checked-but-unconfirmed summary 404s here.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { FocusHeader } from '@/app/components/layout/focus-header';
import { ClarityPageLoader } from '@/components/ui/clarity-loader';
import { BottomBackButton } from '@/app/components/layout/bottom-back-button';
import { TimecodePill } from '@/app/components/shared/timecode-pill';
import { StoryVideoPlayer, type StoryVideoPlayerHandle } from '@/app/components/shared/story-video-player';
import {
  getVideoSummary,
  readMinutes,
  resetSummarisedVideoIdsCache,
  summaryParagraphs,
  type VideoSummary,
} from '@/app/data/video-summaries-service';
import { NotFoundPage } from './not-found-page';

export function VideoSummaryPage() {
  useLanguage();
  const { videoId = '' } = useParams<{ videoId: string }>();
  const playerRef = useRef<StoryVideoPlayerHandle>(null);
  const playerBoxRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<
    { status: 'loading' } | { status: 'missing' } | { status: 'error' } | { status: 'ready'; data: VideoSummary }
  >({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState({ status: 'loading' });
    getVideoSummary(videoId)
      .then((data) => {
        if (!live) return;
        if (data) return setState({ status: 'ready', data });
        // A link may have led here from a stale cached id list — drop it so players re-check.
        resetSummarisedVideoIdsCache();
        setState({ status: 'missing' });
      })
      // A failed load is not a missing summary: say so and offer a retry instead of a 404.
      .catch(() => live && setState({ status: 'error' }));
    return () => {
      live = false;
    };
  }, [videoId, attempt]);

  // P1364: the shared useGoBack rule (via the components' `fallback`) — a cold arrival goes
  // to the feed; anyone else returns to where they came from, including an outside page.
  const BACK_FALLBACK = '/feed';

  // The video is not pinned, so a timestamp far down the page scrolls back up to it, then seeks.
  const seek = (seconds: number) => {
    playerBoxRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
    playerRef.current?.seekTo(seconds);
  };

  if (state.status === 'missing') return <NotFoundPage />;
  if (state.status === 'loading') {
    return (
      <div className="relative" aria-busy="true">
        {/* P1364 UX Notes — loading: the top Back only (no pill until the content renders). P1586: the page
            loader is the one wait state; outside the shell Back sits over it (absolute), so the mark does
            not move down by Back's height. */}
        <div className="absolute inset-x-0 top-0 z-10 mx-auto w-full max-w-2xl px-4 py-6 sm:py-8">
          <FocusHeader fallback={BACK_FALLBACK} />
        </div>
        <ClarityPageLoader />
      </div>
    );
  }
  if (state.status === 'error') {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-8" data-testid="video-summary-error">
        <FocusHeader fallback={BACK_FALLBACK} />
        <p role="alert" className="text-base">
          <Trans>Could not load this video summary. Check your connection and try again.</Trans>
        </p>
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          className="mt-4 inline-flex min-h-11 items-center justify-center rounded-full border border-blue-200 bg-card px-5 text-sm font-medium text-blue-600 transition-colors hover:bg-blue-50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-blue-900 dark:text-blue-400 dark:hover:bg-blue-950/40"
        >
          <Trans>Try again</Trans>
        </button>
      </div>
    );
  }

  const s = state.data;
  const videoUrl = `https://www.youtube.com/watch?v=${s.videoId}`;
  const videoMin = Math.max(1, Math.round(s.durationSeconds / 60));

  return (
    <div
      className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-8 [overflow-wrap:anywhere]"
      data-testid="video-summary-page"
    >
      <FocusHeader fallback={BACK_FALLBACK} />

      <h1 className="text-xl font-semibold leading-snug sm:text-3xl sm:leading-tight">{s.title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        <Trans>{s.channel} · {videoMin}-min video</Trans>
      </p>

      <div ref={playerBoxRef} className="mt-5 scroll-mt-20" data-testid="video-summary-player">
        <StoryVideoPlayer ref={playerRef} videoUrl={videoUrl} durationSeconds={s.durationSeconds} />
      </div>
      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
        <Sparkles className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span><Trans>AI-generated summary</Trans></span>
      </p>

      {s.keyPoints.length > 0 && (
        <section className="mt-10">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Trans>Key points</Trans></h2>
          <ol className="mt-3 space-y-3">
            {s.keyPoints.map((k, i) => (
              <li key={i} className="flex gap-3">
                <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-blue-600 dark:bg-blue-950/40 dark:text-blue-400">
                  {i + 1}
                </span>
                <span className="leading-relaxed">{k}</span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section className="mt-10 border-t border-border pt-8">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Trans>Summary <span className="font-normal normal-case tracking-normal">· {readMinutes(s.summary)}-min read</span></Trans>
        </h2>
        <div className="mt-3 max-w-[65ch] space-y-6 text-base leading-[1.75] text-foreground">
          {summaryParagraphs(s.summary).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      </section>

      {s.moments.length > 0 && (
        <section className="mt-10 border-t border-border pt-8">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"><Trans>Timestamps</Trans></h2>
          <ul className="mt-3 space-y-3">
            {s.moments.map((m, i) => (
              <li key={`${m.t}-${i}`} className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-3">
                <TimecodePill videoUrl={videoUrl} seconds={m.t} onSeek={seek} />
                <span className="min-w-0 flex-1 text-sm text-gray-700 dark:text-gray-300">{m.note}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <BottomBackButton
        fallback={BACK_FALLBACK}
        className="mt-10"
        ariaLabel={t`Go back from the end of the summary`}
      />
    </div>
  );
}

export default VideoSummaryPage;
