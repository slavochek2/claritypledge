import { t } from '@lingui/core/macro';

/** Whole phrases about a point, a story, a canvas or a letter: in many languages the words around the kind change with it. */
export type ShownKind = 'point' | 'story' | 'canvas' | 'letter' | 'canvas_version';

export function kindWord(kind: 'point' | 'story'): string {
  return kind === 'story' ? t`story` : t`point`;
}

export function loadingKind(kind: ShownKind): string {
  if (kind === 'point') return t`Loading point`;
  if (kind === 'story') return t`Loading story`;
  return kind === 'letter' ? t`Loading letter` : t`Loading canvas`;
}

export function couldNotLoadKind(kind: ShownKind): string {
  if (kind === 'point') return t`Couldn't load this point`;
  if (kind === 'story') return t`Couldn't load this story`;
  return kind === 'letter' ? t`Couldn't load this letter` : t`Couldn't load this canvas`;
}

export function attachedKind(kind: ShownKind, title: string): string {
  if (kind === 'point') return t`Attached point: ${title}`;
  if (kind === 'story') return t`Attached story: ${title}`;
  if (kind === 'canvas_version') return t`Attached canvas version: ${title}`;
  return kind === 'letter' ? t`Attached letter: ${title}` : t`Attached canvas: ${title}`;
}

export const detailsForKind = (kind: 'point' | 'story'): string => (kind === 'story' ? t`Details for this story` : t`Details for this point`);
export const moreActionsForKind = (kind: 'point' | 'story'): string => (kind === 'story' ? t`More actions for this story` : t`More actions for this point`);
