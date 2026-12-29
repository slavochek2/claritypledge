/**
 * @file IntroductionFilm.tsx
 * @description P1900: the founder's short video on why an event asks for the introduction. The recording is vertical, so
 * the page shows one small vertical picture beside the short line (children), and the video opens full screen: inline it
 * would push the form's questions off a phone. A wide tile read as two videos side by side (founder, 2026-12-22).
 * Two cuts of one take: 'event' (says "before this event") for the registration form, 'general' (no event wording) for /prepare.
 */
import { useLanguage } from '@/i18n/use-language';
import { copyOf, follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { PlayIcon } from 'lucide-react';
import { useSeenOnce } from '@/app/components/shared/use-seen-once';
import { VideoLightbox } from '@/app/components/shared/video-lightbox';
import { analytics } from '@/lib/mixpanel';
import { publicMediaUrl } from '@/lib/public-media';
import { formatTimecode } from '@/lib/video';
import { cn } from '@/lib/utils';

const mediaUrl = (file: string) => publicMediaUrl(`introduction/${file}`);

const CUTS = copyOf(() => ({
  event: { file: 'why-introduction-event-v1.mp4', seconds: 47, link: t`Watch why I ask for this` },
  general: { file: 'why-introduction-general-v1.mp4', seconds: 39, link: t`Watch why this matters` },
} as const));
const POSTER = 'why-introduction-v2-poster.jpg';
let FILM_NAME = follow(() => t`Slava on why the introduction matters`, (words) => { FILM_NAME = words; });

export function IntroductionFilm({ cut, location, className, children }: {
  cut: keyof typeof CUTS;
  /** Which page showed it (analytics). */
  location: 'hike_form' | 'prepare';
  className?: string;
  /** The short line for people who do not play it. */
  children: ReactNode;
}) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const played = useRef(false);
  useSeenOnce(ref, () => analytics.track('introduction_film_seen', { location }));
  const { file, seconds, link } = CUTS[cut];
  const play = (e: MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.focus(); // Safari does not focus a tapped button; the player returns focus to whatever had it.
    if (!played.current) analytics.track('introduction_film_play', { location });
    played.current = true;
    setOpen(true);
  };
  return (
    <div className={cn('flex items-center gap-4 text-left', className)}>
      <button
        ref={ref}
        type="button"
        onClick={play}
        aria-label={t`Play video: ${FILM_NAME}`}
        data-testid="introduction-film"
        className="group relative block aspect-[3/4] w-28 shrink-0 overflow-hidden rounded-lg bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <img src={mediaUrl(POSTER)} alt="" className="absolute inset-0 h-full w-full object-cover" />
        {/* At the bottom, on the shirt: the button never covers the face. */}
        <span className="absolute inset-x-0 bottom-1.5 flex justify-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 shadow-lg ring-2 ring-white transition-colors group-hover:bg-blue-700">
            <PlayIcon className="h-4 w-4 translate-x-px fill-white text-white" aria-hidden="true" />
          </span>
        </span>
      </button>
      <div className="min-w-0 flex-1 space-y-1">
        {children}
        <button type="button" onClick={play} className="flex min-h-10 items-center rounded-sm text-left text-sm font-medium text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2" data-testid="introduction-film-link">
          {link} ({formatTimecode(seconds)})
        </button>
      </div>
      <VideoLightbox src={mediaUrl(file)} poster={mediaUrl(POSTER)} alt={FILM_NAME} open={open} onOpenChange={setOpen} />
    </div>
  );
}
