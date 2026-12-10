/**
 * @file EventDemoFilm.tsx
 * P1819: the demo film an event page shows. The event stores a key ('short' | 'full'), never a URL; anything else shows nothing.
 * 'short' shows the short cut with a link that swaps in the full film in place.
 */
import { useState } from 'react';
import { analytics } from '@/lib/mixpanel';
import { Mp4VideoFacade } from '@/app/components/shared/mp4-video-facade';
import { DEMO_VIDEO, DEMO_VIDEO_SHORT, HOW_IT_WORKS } from '@/app/content/how-it-works-demo';
import { demoFilmOf, type DemoFilmChoice } from '@/app/data/meeting-question-model';

export function EventDemoFilm({ film }: { film: DemoFilmChoice | null | undefined }) {
  const choice = demoFilmOf(film);
  const [swapped, setSwapped] = useState(false);
  const [failed, setFailed] = useState(false);

  const showFull = choice === 'full' || (choice === 'short' && swapped && DEMO_VIDEO !== null);
  const video = showFull ? DEMO_VIDEO : DEMO_VIDEO_SHORT;
  if (!choice || !video) return null;

  return (
    <section className="mb-6 max-w-md" data-testid="event-demo-film">
      {/* [FOUNDER DECISION: heading wording, proposed 2026-12-10] */}
      <h2 className="mb-2 text-base font-semibold">See a product demo</h2>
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
      {choice === 'short' && !showFull && DEMO_VIDEO !== null && (
        <button
          type="button"
          onClick={() => { setFailed(false); setSwapped(true); }}
          className="mt-1 inline-flex min-h-10 items-center text-sm text-blue-600 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          Full film, 6 min
        </button>
      )}
    </section>
  );
}
