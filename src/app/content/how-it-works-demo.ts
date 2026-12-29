/**
 * P1704 — content and the demo video constant for the "How it works" section on the six
 * use-case pages (/builders, /change-managers, /hiring, /founder, /hospitals, /coach).
 * Wording approved by the founder 2026-11-25, taken from the demo film.
 */

import { copyOf } from "@/i18n/copy";
import { t } from "@lingui/core/macro";
import { publicMediaUrl } from "@/lib/public-media";

/** The page that shows the section; becomes the `location` of demo_video_seen / demo_video_play. */
export type UseCaseLocation = "builders" | "change-managers" | "hiring" | "founder" | "hospitals" | "coach";

export interface DemoVideo {
  src: string;
  poster: string;
  posterAlt: string;
  playLabel: string;
  captions?: string;
  durationSeconds?: number;
}

export const HOW_IT_WORKS = copyOf(() => ({
  heading: t`How ClarityPledge works`,
  // The five steps are the demo film's own (v4.8 step bar), worded from its narration, so the page and the film say the same thing.
  steps: [
    { title: t`Increase the will`, text: t`Learn why gaps happen. We coach where it's hard.` },
    { title: t`Agree on expectations`, text: t`Everyone opts in to answer one question honestly.` },
    { title: t`Surface high-stakes decisions`, text: t`One press turns a decision into a point.` },
    { title: t`Decrease the friction`, text: t`Two numbers reveal a gap in three seconds.` },
    { title: t`Improve the skill`, text: t`Each explain-back shows how well you listened.` },
  ],
  errorLine: t`The video could not load. Please try again later.`,
} as const));

/**
 * The product demo (v4.8 full cut, 6:26), offered only on event pages, set in a product
 * team's kickoff. The video is 16:9 and its poster has no text in its centre, where the play button
 * sits (P1682). Captions are burned in.
 */
export const DEMO_VIDEO: DemoVideo | null = copyOf(() => ({
  src: publicMediaUrl("demo/product-demo-v4.8-v1.mp4"),
  poster: publicMediaUrl("demo/product-demo-v4.8-poster-v1.jpg"),
  posterAlt: t`A video call with five team members, the opening of the ClarityPledge product demo`,
  playLabel: t`Play the product demo`,
  durationSeconds: 386,
}));

/**
 * The super-short cut of the same film (v4.8, 2:57): the same story with less setup, for every
 * use-case page that has a film (founder choice, P1731, widened 2026-12-22). Same poster frame.
 */
export const DEMO_VIDEO_SHORT: DemoVideo = copyOf(() => ({
  src: publicMediaUrl("demo/product-demo-v4.8-super-short-v1.mp4"),
  poster: publicMediaUrl("demo/product-demo-v4.8-super-short-poster-v1.jpg"),
  posterAlt: t`A video call with five team members, the opening of the ClarityPledge product demo`,
  playLabel: t`Play the product demo`,
  durationSeconds: 177,
}));

/**
 * Which film each page shows. Each page is meant to get its own film (same five steps, its own
 * people and meeting); until it exists, a page shows the shared demo's super-short cut, or no film
 * (null) where the shared demo's setting would put its visitors off. /hospitals: clinical staff, not a software team.
 */
export const DEMO_BY_PAGE: Record<UseCaseLocation, DemoVideo | null> = {
  builders: DEMO_VIDEO_SHORT,
  "change-managers": DEMO_VIDEO_SHORT,
  hiring: DEMO_VIDEO_SHORT,
  founder: DEMO_VIDEO_SHORT,
  coach: DEMO_VIDEO_SHORT,
  hospitals: null,
};

/** Window event the hero's "Watch demo video" button sends; the page's How it works section scrolls to its film and starts it. */
export const PLAY_DEMO_EVENT = "clarity:play-demo";
