/**
 * @file ChatsEmptyState.tsx
 * @description P1801: what Inbox shows a signed-in person who has no chat besides their own agent chat. Since
 * a signed-in "/" lands on Chats for everyone, this screen has to be worth landing on (the October problem,
 * decisions.md 2026-10-22 P1545): a short line and the ways on — New meeting, Find people, See the feed.
 *
 * One primary (P955): New meeting when it is offered, else Find people. `onNewMeeting` is optional because
 * P1748's New meeting menu is a separate build; until it passes the handler, the button is absent rather
 * than rendered and dead. The secondaries are the blue-bordered outline, never white or grey (P1529 G1).
 */
import type { Ref } from 'react';
import { Link } from 'react-router-dom';
import { NewspaperIcon, UserPlusIcon, VideoIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { FEED_PATH } from '@/app/components/layout/app-shell/shell-nav';

/** Spec Solution 4: the primary is the only full-width button; the secondaries size to their label. */
const PRIMARY = 'min-h-11 w-full';
const SECONDARY = 'min-h-11 px-5';

export function ChatsEmptyState({
  onFindPeople,
  findPeopleRef,
  onNewMeeting,
}: {
  /** Opens New message (its @handle search and My code). */
  onFindPeople: () => void;
  /** Where focus returns when New message closes. */
  findPeopleRef?: Ref<HTMLButtonElement>;
  /** P1748's New meeting menu; absent until that build wires it in. */
  onNewMeeting?: () => void;
}) {
  const findIsPrimary = !onNewMeeting;
  return (
    <div data-testid="chats-empty" className="mx-auto flex w-full max-w-xs flex-col items-center gap-3 px-6 py-10 text-center">
      <p className="text-sm text-muted-foreground">Your chats will show here</p>
      {onNewMeeting && (
        <Button type="button" data-variant="primary" className={PRIMARY} onClick={onNewMeeting}>
          <VideoIcon aria-hidden="true" />
          New meeting
        </Button>
      )}
      <Button
        ref={findPeopleRef}
        type="button"
        variant={findIsPrimary ? 'default' : 'outline'}
        data-variant={findIsPrimary ? 'primary' : undefined}
        className={findIsPrimary ? PRIMARY : SECONDARY}
        onClick={onFindPeople}
      >
        <UserPlusIcon aria-hidden="true" />
        Find people
      </Button>
      <Button asChild variant="outline" className={SECONDARY}>
        <Link to={FEED_PATH}>
          <NewspaperIcon aria-hidden="true" />
          See the feed
        </Link>
      </Button>
    </div>
  );
}
