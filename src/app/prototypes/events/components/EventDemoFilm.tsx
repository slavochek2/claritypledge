/**
 * @file EventDemoFilm.tsx
 * P1819: the demo film an event page shows. The event stores a key ('short' | 'full'), never a URL; anything else shows nothing.
 * No full-film link (founder 2026-12-10: "does nothing").
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { useState } from 'react';
import { analytics } from '@/lib/mixpanel';
import { Mp4VideoFacade } from '@/app/components/shared/mp4-video-facade';
import { DEMO_VIDEO, DEMO_VIDEO_SHORT, HOW_IT_WORKS } from '@/app/content/how-it-works-demo';
import { demoFilmOf, type DemoFilmChoice } from '@/app/data/meeting-question-model';

export function EventDemoFilm({ film }: { film: DemoFilmChoice | null | undefined }) {
  useLanguage();
  const choice = demoFilmOf(film);
  const [failed, setFailed] = useState(false);

  const showFull = choice === 'full';
  const video = showFull ? DEMO_VIDEO : DEMO_VIDEO_SHORT;
  if (!choice || !video) return null;

  return (
    <section className="mb-6 max-w-md" data-testid="event-demo-film">
      {/* [FOUNDER DECISION: heading wording, proposed 2026-12-10] */}
      <h2 className="mb-2 text-base font-semibold"><Trans>See how the solution works</Trans></h2>
      {failed ? (
        <div
          role="alert"
          className="flex aspect-video w-full items-center justify-center rounded-2xl bg-muted px-6 text-center text-muted-foreground ring-1 ring-border"
        >
          {HOW_IT_WORKS.errorLine}
        </div>
      ) : (
        <Mp4VideoFacade
          key={showFull ? 'full' : 'short'}
          src={video.src}
          poster={video.poster}
          posterAlt={video.posterAlt}
          playLabel={video.playLabel}
          captions={video.captions}
          durationSeconds={video.durationSeconds}
          onPlay={() => analytics.track('demo_video_play', { location: 'event' })}
          onError={() => setFailed(true)}
        />
      )}
      {/* Founder 2026-12-18: the manifesto link sits under the film, after the registration content. */}
      <p className="mt-2 text-sm text-muted-foreground">
        <Trans>Want the why and the how behind this?{' '}
        <a href="/manifesto" target="_blank" rel="noopener" className="text-blue-600 underline underline-offset-2 dark:text-blue-400">
          Read the manifesto
        </a></Trans>
      </p>
    </section>
  );
}
