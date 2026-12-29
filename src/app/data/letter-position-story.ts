/** A story the receiver of a letter wrote about one of its points, seen by the letter's two people only (P904). */
export interface LetterPositionStory {
  storyId: string;
  authorId: string;
  authorName: string;
  authorAvatarUrl: string | null;
  authorAvatarColor: string | null;
  authorHasPledged: boolean;
  content: string;
  tags: string[];
  isOwn: boolean;
  /** The delivery it answers: through it the translation is read (P1945). */
  deliveryId?: string;
}
