/**
 * @file StartStoryControls.tsx
 * @description P1632: the story buttons' own controls. Each one presses through useStartStory, so the big cards and pages that draw them
 * hold no Mirror logic of their own. `press` says what to start and where to go when the Mirror is not used (story-press.ts).
 */
import { useLanguage } from '@/i18n/use-language';
import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { CardSlotLink } from '@/app/components/shared/presentational/card-footer';
import type { StoryPress } from './story-press';
import { useStartStory } from './use-start-story';

/** The card's slot link: "+ Add a story" for a point (`copy`), "+ Add a point" for a story. `onClick`, when given, replaces the press. */
export function StartStorySlot({ press, copy, onClick }: { press: StoryPress; copy?: { ctaText: string; ariaLabel: string }; onClick?: () => void }) {
  useLanguage();
  const startStory = useStartStory();
  const go = onClick ?? (() => startStory(press.start, press.today, press.place));
  return copy ? <CardSlotLink kind="add-story" copy={copy} onClick={go} /> : <CardSlotLink kind="add-point" onClick={go} />;
}

/** A plain button that starts the story and never lets the click reach the card under it. `onPress`, when given, replaces the press. */
export function StartStoryButton({ press, onPress, children, ...rest }: Omit<ComponentProps<'button'>, 'onClick'> & {
  press: StoryPress; onPress?: () => void; children: ReactNode;
}) {
  useLanguage();
  const startStory = useStartStory();
  const onClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (onPress) onPress();
    else startStory(press.start, press.today, press.place);
  };
  return <button {...rest} onClick={onClick}>{children}</button>;
}

/**
 * A link to today's page: an ordinary click starts the Mirror instead, a click that opens a new tab keeps the link.
 * An `onClick` from a wrapper (a menu item drawn asChild) still runs after it, in the order a Slot composes them.
 */
export function StartStoryLink({ press, children, onClick, ...rest }: Omit<ComponentProps<typeof Link>, 'to'> & { press: StoryPress }) {
  useLanguage();
  const startStory = useStartStory();
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    startStory.fromLink(e, press.start, press.today, press.place);
    onClick?.(e);
  };
  return <Link {...rest} to={press.today} onClick={click}>{children}</Link>;
}
