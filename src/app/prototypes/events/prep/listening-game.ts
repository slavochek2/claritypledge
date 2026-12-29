/**
 * @file listening-game.ts
 * @description P1685 — the Listening Game screen's words, video address and the standalone switch.
 * The game is its own numbered step (`game`, tracked part `listening_game`) right after the story, before the principle (ListeningGameScreen.tsx).
 */
import { copyOf } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { publicMediaPosterFor, publicMediaUrl } from '@/lib/public-media';

/** Founder-approved wording (D2). One place to change the words. */
export const LISTENING_GAME_COPY = copyOf(() => ({
  heading: t`The Listening Game`,
  subtitle: t`What you mean (intended meaning) and what the other person understands (interpreted meaning) often differ, and the gap stays hidden. The Listening Game gives you roles that reveal it in 3 seconds.`,
  rolesHeading: t`The roles`,
  roles: [
    { name: t`Speaker`, text: t`shares anything they like, then asks: "How well do you think you understand me, from 0 to 10?"` },
    { name: t`Listener`, text: t`explains back what they heard, without arguing. Their own view waits until they switch roles.` },
    { name: t`Observer`, text: t`rings the bell when the listener steps out of their role, or when one person takes most of the speaking time.` },
  ],
  closing: t`When everyone knows the roles, asking "did I get you?" stops being awkward. It's just the game.`,
  playLabel: t`Play the Listening Game video`,
  posterAlt: t`The Listening Game: a speaker, a listener and an observer with a bell at one table`,
} as const));

/** P1706 (exploration): the printed lanyard card's two sides, wording as printed (docs/events/badges/single.html).
 *  The job text addresses the partner, who reads it off the wearer's chest. Caption: founder-approved. */
export const ROLE_CARDS = copyOf(() => ({
  heading: t`The cards`,
  caption: t`Speaker and listener each wear a two-sided card, with the job written for the person facing them. Flip it when you switch roles.`,
  sides: [
    { id: 'speaker', role: t`SPEAKER`, color: '#C2410C', label: t`Front of the card`, job: [t`Explain back what I mean.`, t`Ask me open questions.`] },
    { id: 'listener', role: t`LISTENER`, color: '#1864AB', label: t`Back of the same card`, job: [t`Ask me, “How well do you think you understand me, from 0 to 10?”`] },
  ],
} as const));

/** The switch for standalone and join /prepare (false removes the step). Event preparations read `recipe.prepare.listeningGame`. */
export const STANDALONE_LISTENING_GAME = true;

/** The join learning steps, one list: the join intro (org-join-part1) and PreparePage's JOIN_LEARNING_STEPS read it. */
export function joinStepsFor(game: boolean): ('story' | 'game' | 'principle' | 'cmp7')[] {
  return game ? ['story', 'game', 'principle', 'cmp7'] : ['story', 'principle', 'cmp7'];
}
export const JOIN_STEPS = joinStepsFor(STANDALONE_LISTENING_GAME);

/** Dev only: the file is not uploaded yet, so the dev server resolves a gitignored folder outside public/
 *  (vite.config.ts, p1685-local-media). The literal sits inside the DEV branch so a build drops it. */
export const listeningGameVideoUrl = () =>
  import.meta.env.DEV ? '/local-media/event-prep/listening-game-v4.mp4' : publicMediaUrl('event-prep/listening-game-v4.mp4');
export const listeningGamePosterUrl = () => publicMediaPosterFor(listeningGameVideoUrl());
