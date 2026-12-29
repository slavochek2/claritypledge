import { plural, t } from '@lingui/core/macro';

/** "1 story", "3 stories". */
export function storyCountLabel(stories: unknown[]): string {
  return plural(stories.length, { one: '# story', other: '# stories' });
}

/** The same count on an embedded card, where it opens the point page. */
export function linkedStoryCountLabel(stories: unknown[]): string {
  return plural(stories.length, { one: '# story linked', other: '# stories linked' });
}

/** Name of the control that opens and closes a point's stories. */
export function storiesToggleLabel(expanded: boolean): string {
  return expanded ? t`Collapse linked stories` : t`Expand linked stories`;
}

/** Describes a quoted story's `Details` button by its author. */
export function storyByLine(name: string): string {
  return name ? t`Story by ${name}` : t`Story by an author`;
}
