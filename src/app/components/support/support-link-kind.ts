/** P1888: which links of an answer are drawn as cards. What a link is follows from its address alone. */
import type { SupportLink } from '../../../../supabase/functions/_shared/support-links.generated.ts';

export type SupportCardLink = { link: SupportLink; kind: 'story' | 'point' | 'video'; id: string };

const KINDS = [
  ['story', /^\/story\/([0-9a-f-]{36})$/],
  ['point', /^\/point\/([0-9a-f-]{36})$/],
  ['video', /^https:\/\/www\.youtube\.com\/watch\?v=([\w-]{11})$/],
] as const;

export function supportCardLink(link: SupportLink): SupportCardLink | null {
  for (const [kind, shape] of KINDS) {
    const id = link.to.match(shape)?.[1];
    if (id) return { link, kind, id };
  }
  return null;
}

/**
 * At most one card per kind, so an answer on a phone does not become a feed; everything else stays a button. A card in
 * `failed` (by its address) becomes a button too, and the next one of its kind is not promoted.
 */
export function splitLinks(links: readonly SupportLink[], failed: readonly string[] = []): { cards: SupportCardLink[]; buttons: SupportLink[] } {
  const cards: SupportCardLink[] = [];
  for (const link of links) {
    const card = supportCardLink(link);
    if (card && !cards.some((c) => c.kind === card.kind)) cards.push(card);
  }
  const shown = cards.filter((c) => !failed.includes(c.link.to));
  return { cards: shown, buttons: links.filter((l) => !shown.some((c) => c.link === l)) };
}

/** Our own copy of a video's picture (public/support-videos), so YouTube is contacted only when the video is opened. */
export const videoPicture = (id: string) => `/support-videos/${id}.webp`;
