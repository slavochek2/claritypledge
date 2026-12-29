/**
 * @file translate-ref.ts
 * @description P1945 B1: names a story or point for "Translate" where the same card is shown both live and inside a letter.
 */
import type { ContentRef } from '@/app/data/translate-content-service';

/** Undefined: the live story or point. An object: the letter's own copy of it. Null: a letter nothing can name (a preview). */
export type TranslateIn = { letter?: string; token?: string } | null;

export function translateRef(kind: 'story' | 'point', id: string, translateIn?: TranslateIn): ContentRef | null {
  if (translateIn === null || !id) return null;
  return translateIn ? { kind: `letter_${kind}`, id, ...translateIn } : { kind, id };
}

/** The letter a story or point is shown from. A preview's snapshot has no letter id, so it names nothing to translate. */
export function letterOf(snapshot: { letter_id?: string | null }, invitation?: string): TranslateIn {
  if (!snapshot.letter_id) return null;
  return { letter: snapshot.letter_id, ...(invitation ? { token: invitation } : {}) };
}

/** `?token=` is stripped from the address after sign-in, so the agreement's own copy stands in. */
export function agreementRef(agreement: { id: string; invitationToken?: string | null }, tokenInAddress: string): ContentRef {
  const token = tokenInAddress || agreement.invitationToken;
  return { kind: 'agreement', id: agreement.id, ...(token ? { token } : {}) };
}

/** A story, unless the place it sits in is one control or inert, or shows a private story the server cannot read for this viewer. */
export const storyRef = (id: string, blocked: boolean | undefined): ContentRef | null => (blocked ? null : { kind: 'story', id });
