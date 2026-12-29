/** Length limits of the story page's text fields. */

/** Soft character marker — nudge to keep points concise */
export const POINT_CHAR_SOFT = 140;
/** Hard character max */
export const POINT_CHAR_MAX = 1000;

/** Story edit soft nudge */
export const STORY_CHAR_SOFT = 2000;
/** Story edit hard max (mirrors DB CHECK constraint) */
export const STORY_CHAR_MAX = 10000;

/** Display length: count only visible text, excluding URL portions of [text](url) links. */
const LINK_RE = /\[([^\]]*)\]\(https?:\/\/[^)]+\)/g;
export function displayLength(text: string): number {
  // Replace each [label](url) with just the label, then measure
  return text.replace(LINK_RE, '$1').length;
}
