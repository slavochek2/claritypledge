/** The words of a story in a list, clamped until opened, with "Translate" under them (P1945). `children` draws the original or the translation. */
import type { ReactNode, Ref } from 'react';
import { Translatable } from './Translatable';

interface ClampedStoryTextProps {
  story: { id: string; content: string };
  expanded: boolean;
  /** The paragraph: the card measures it to know whether the clamp hides anything. */
  textRef: Ref<HTMLParagraphElement>;
  children: (words: string) => ReactNode;
}

export function ClampedStoryText({ story, expanded, textRef, children }: ClampedStoryTextProps) {
  return (
    <Translatable of={{ kind: 'story', id: story.id }} text={story.content}>{(words) => (
      <p ref={textRef} id={`story-text-${story.id}`} className={`text-foreground text-base break-words ${!expanded ? 'line-clamp-[40]' : ''}`}>{children(words)}</p>
    )}</Translatable>
  );
}
