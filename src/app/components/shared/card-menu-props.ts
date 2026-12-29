/**
 * @file card-menu-props.ts
 * @description P1763: the parts of a card's `⋯` menu that depend on whose card it is: the share text, and who may
 * report it. Kept here so the big card files pass one line.
 */
import { t } from '@lingui/core/macro';
type Id = string | null | undefined;

export function storyMenuProps(story: { content: string; authorId: string }, authorName: string, viewerId: Id) {
  return {
    title: t`${authorName}'s story`,
    description: story.content.slice(0, 100),
    report: { authorId: story.authorId, viewerId },
  };
}

/** `authorId === null` is a public point with no author (reportable by any signed-in viewer); `undefined` is unknown. */
export function pointMenuProps(text: string, authorId: Id, viewerId: Id, fromUserId?: string) {
  return { description: text.slice(0, 100), fromUserId, report: { authorId, viewerId } };
}

/** A point on someone's profile: the profile's owner stands for its author. */
export function ownerPointMenuProps(text: string, owner: { id: string } | undefined, viewerId: Id, firstValidatorId?: string | null) {
  // The point's own author wins when known: null is authorless, and the viewer's own point never shows Report.
  // Without it, the profile's owner stands for the author.
  const author = firstValidatorId === undefined ? owner?.id : firstValidatorId;
  return pointMenuProps(text, author, viewerId, owner?.id);
}
