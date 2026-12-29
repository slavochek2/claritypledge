/**
 * P1392/P1397/P1401 (founder): story 1 featured for signed-out visitors. Collapsed it is one
 * compact bar that already says what the story is — the author's photo, the title, and the
 * video's own thumbnail with a play button. Tapping the bar expands the full card in place;
 * tapping PLAY expands it AND starts the video (founder, 2026-10-04: "so they don't need to
 * uncollapse and then click on play"). No pin icon: across the app the pin marks a Point.
 * Renders nothing on any failure; the feed never waits on it.
 */
import { useLanguage } from "@/i18n/use-language";
import { follow } from "@/i18n/copy";
import { Trans } from "@lingui/react/macro";
import { t } from "@lingui/core/macro";
import { Skeleton } from "@/components/ui/skeleton";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDownIcon, ChevronUpIcon, PlayIcon } from "lucide-react";
import { storiesService } from "@/app/data/stories-service";
import { getStoryBySlug } from "@/app/data/stories-service-real";
import { FeedStoryCard } from "@/app/components/feed/feed-story-card";
import { GravatarAvatar } from "@/components/ui/gravatar-avatar";
import { getThumbnailUrl } from "@/lib/video";
import type { PointSummary, StoryWithAuthor } from "@/app/types";
import { withStoryMovement } from "@/app/data/movement-for-list";

export const PINNED_STORY_SLUG = "st1";
/** Founder-approved label for st1 (event-links.ts, 2026-09-16). */
let PINNED_STORY_TITLE = follow(() => t`Three kinds of understanding`, (words) => { PINNED_STORY_TITLE = words; });

export function PinnedStory({ onResolved }: { onResolved?: (storyId: string) => void }) {
  useLanguage();
  const [story, setStory] = useState<StoryWithAuthor | null>(null);
  const [open, setOpen] = useState(false);
  const [autoPlay, setAutoPlay] = useState(false);
  const [points, setPoints] = useState<PointSummary[] | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const pointsRequested = useRef(false);
  const panelId = useId();

  // The story itself loads up front: the collapsed bar shows its author and video.
  useEffect(() => {
    let cancelled = false;
    // One request: the slug resolves to the story's row directly (was resolveStorySlug + getStory).
    // P1061: the story and its "N moved" count arrive together (a failed count leaves the story without one), so
    // the chip is never added after the card.
    getStoryBySlug(PINNED_STORY_SLUG)
      .then(withStoryMovement)
      .then((s) => {
        if (cancelled) return;
        if (!s) {
          setFailed(true);
          return;
        }
        setStory(s);
        onResolved?.(s.id);
      })
      .catch(() => {
        if (!cancelled) setFailed(true); // no featured story is the fallback
      });
    return () => {
      cancelled = true;
    };
    // onResolved is a stable state setter from the caller
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Its points load on first open only.
  useEffect(() => {
    if (!open || !story || pointsRequested.current) return;
    pointsRequested.current = true;
    storiesService
      .getPointsForStories([story.id])
      .then((map) => setPoints(map.get(story.id) ?? []))
      .catch(() => {
        /* the card hides its points expander, as in the feed */
      });
  }, [open, story]);

  // P1406: hold the bar's place while it loads so the cards below don't jump; a failed
  // load (failed=true) collapses to nothing.
  if (!story) return failed ? null : <Skeleton data-testid="pinned-story-placeholder" className="h-[70px] rounded-lg border border-blue-100 bg-blue-50/60" />;
  // Only a playable story video earns a play button (story cards play YouTube; a hosted MP4,
  // as on test's st1, renders as the picture). A play button that cannot play would mislead.
  const thumb = getThumbnailUrl(story.videoUrl);

  const toggle = () => {
    // Reopening by the bar never replays: autoplay belongs to the play button only.
    setAutoPlay(false);
    setOpen((v) => !v);
  };

  // P1406 (founder): open, the blue box WRAPS the story — the bar on top (no photo: the card
  // carries it), the card inside — so it reads as one thing that opened. Chevron only, in both
  // states: a "Hide" that has no "Show" counterpart read as odd.
  // P1408 (review): ONE toggle button in both states, so keyboard focus survives the toggle.
  return (
    <section data-testid="pinned-story" className={`rounded-lg border border-blue-200 bg-blue-50 ${open ? "p-2" : ""}`}>
      <div className={`flex items-center gap-3 ${open ? "" : "px-3 py-2.5"}`}>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          className={`flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${open ? "px-1 py-0.5 hover:bg-blue-100" : ""}`}
        >
          {!open && (
            <GravatarAvatar
              name={story.authorName}
              photoUrl={story.authorAvatarUrl}
              avatarColor={story.authorAvatarColor}
              size="sm"
              isPledger={story.authorHasPledged ?? false}
            />
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-medium uppercase tracking-wide text-blue-700"><Trans>Featured story</Trans></span>
            <span className="block line-clamp-2 text-sm font-semibold text-foreground">{PINNED_STORY_TITLE}</span>
          </span>
          {open ? (
            <ChevronUpIcon className="h-5 w-5 shrink-0 text-blue-700" aria-hidden />
          ) : (
            <ChevronDownIcon className="h-5 w-5 shrink-0 text-blue-700" aria-hidden />
          )}
        </button>
        {!open && thumb && (
          <button
            type="button"
            onClick={() => {
              setAutoPlay(true);
              setOpen(true);
            }}
            aria-label={t`Play the video: ${PINNED_STORY_TITLE}`}
            data-testid="pinned-story-play"
            className="relative h-12 w-20 shrink-0 overflow-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src={thumb} alt="" className="h-full w-full object-cover" />
            <span className="absolute inset-0 flex items-center justify-center bg-black/25">
              <PlayIcon className="h-5 w-5 fill-white text-white" aria-hidden />
            </span>
          </button>
        )}
      </div>
      {open && (
        <div id={panelId} data-testid="pinned-story-expanded" className="mt-2">
          <FeedStoryCard story={story} linkedPoints={points} autoPlay={autoPlay} />
        </div>
      )}
    </section>
  );
}
