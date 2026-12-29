/**
 * @file quoted-point-card.tsx
 * @description P1212 §5 — one point, rendered inside a story card.
 *
 * EXTRACTED FROM `profile-page-v2.tsx` (2026-09-04), unchanged in behaviour.
 *
 * WHY THE MOVE. This was a module-private function inside the profile page, so the feed
 * could not render it and rendered bare `<button>` text lines instead: the same relation,
 * a card on one surface and loose text on another. That is the identical failure §4 fixed
 * for `StoryMedia`, whose own diagnosis reads "the profile page uses its own private
 * `StoryCardFull` ... and never imports `StoryMedia`". A private component IS the drift
 * mechanism this spec exists to close, so §5's fix is extraction, not re-implementation.
 *
 * `data-testid="quoted-point-card"` is the parity handle: a test can assert that every
 * surface expanding a story's points renders THROUGH this component. A test that merely
 * finds the statement text on screen cannot — the bare-button version passed exactly that.
 */

import { useLanguage } from '@/i18n/use-language';
import { useState, useEffect, useMemo, useRef, useId } from 'react';
import { TranslateLine } from '@/app/components/shared/TranslateLine';
import { useTranslated } from '@/app/components/shared/use-translated';
import { Pin, Ear } from 'lucide-react';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { useAgentAccountIds } from '@/app/contexts/agent-accounts-context';
import { AgentByline } from '@/app/components/shared/agent-byline';
import { InlineVisibilityIcon } from '@/app/components/shared/visibility-badge';
import { TagPills } from '@/app/components/shared/tag-pills';
import { PositionButtons, PositionBadge } from '@/app/components/shared';
import { linkifyText } from '@/app/utils/linkify';
import { stripHashtags } from '@/lib/utils';
import { adjustPositionCounts, toSevenPointCounts } from '@/app/utils/position-helpers';
import type { PositionType, PointSummary } from '@/app/types';
import type { Position } from '@/app/components/shared/prototype-types';
import { NestedDetailsButton } from '@/app/components/shared/card-footer-controls';
import { useOpenPath } from '@/app/components/shared/links-in-new-tab';

/** Mirrors the route helper the profile page defines locally. */
const detailRoutes = {
  point: (id: string, profileId?: string) => (profileId ? `/point/${id}?from=${profileId}` : `/point/${id}`),
};

export interface QuotedPointCardProps {
  point: PointSummary;
  /**
   * THE SIX `author*` PROPS DESCRIBE THE PERSON WHOSE **POSITION** IS BEING SHOWN — not the
   * person who wrote the point. The naming is misleading and the distinction is load-bearing,
   * so it is stated here rather than left to be inferred from the call sites.
   *
   * They exist only to caption `point.profileSubjectPosition`, and the header that uses them
   * is gated on it (below). The profile passes the profile SUBJECT and the subject's stance,
   * which is coherent and is the whole point of the row: *"Yann LeCun disagrees with this"* is
   * a true and useful thing to render above a point somebody else wrote.
   *
   * **They must be supplied consistently with `profileSubjectPosition`, from the same person.**
   * A caller that opens the header by supplying a position from one person while passing these
   * six from another renders a misattribution: `quotedIsAgent` is computed from `authorId`, so
   * the agent chip, the drained chrome and the `AgentByline` would all describe the wrong
   * party. That is not reachable today — the feed passes the story's author and supplies no
   * position, so the header does not render at all — but it is one prop away, and the review
   * that raised it read these props as naming the point's author, which is exactly the misread
   * this comment exists to stop.
   *
   * Note what this component canNOT do: `PointSummary` carries no author field, and
   * `getPointsForStories` selects none. So there is no way to render "who wrote this point"
   * here even if a caller wanted to — any future need for that must add `points.author_id` to
   * the query first, and must not reuse these six.
   */
  authorId: string;
  authorName: string;
  authorAvatarUrl?: string;
  authorAvatarColor?: string;
  authorEarCount?: number;
  authorHasPledged: boolean;
  /**
   * Profile whose page the reader is ON, appended as `?from=` so the point page can offer
   * a way back. **Omit it on surfaces the reader did not reach through a profile** — the
   * feed is one. Passing the story's author here would send a feed reader "back" to a page
   * they were never on. This is the ONE behavioural difference between the two callers,
   * and it is a difference in the READER's route, not in the rendering.
   */
  fromProfileId?: string;
  currentUserId?: string;
  /**
   * Record the position. May report the outcome: resolving `false` means the write did not land
   * (blocked offline, failed, timed out) and the optimistic selection is taken back (P1369).
   * Returning nothing keeps the old contract — the selection stays.
   */
  onPositionSelect?: (position: Position) => unknown; // resolving to `false` takes the vote back
  /**
   * P1372: explicit "Clear position" row in the intensity menu (P847 Model C′). Opt-in per
   * caller: pass it only where removal is actually wired — the feed's handler ignores null,
   * so a Clear row there would do nothing.
   */
  onPositionClear?: () => void;
  /**
   * P1424 — set by the LIST cards only (feed/stake story card, profile StoryCardFull): the box no
   * longer opens on a body tap, and its own `Details →` is the only way in, as P1415 made the card
   * body itself. Absent elsewhere, where the box keeps tap-to-open.
   */
  openViaDetails?: boolean;
}

export function QuotedPointCard({
  point,
  authorId,
  authorName,
  authorAvatarUrl,
  authorAvatarColor,
  authorEarCount,
  authorHasPledged,
  fromProfileId,
  currentUserId,
  onPositionSelect,
  onPositionClear,
  openViaDetails = false,
}: QuotedPointCardProps) {
  useLanguage();
  const { isAgentAccountId: isAgentQuoted, isLoading: quotedIdentityPending } = useAgentAccountIds();
  const quotedIsAgent = isAgentQuoted(authorId);
  const nameId = useId(); // P1424: describes the nested `Details →` by this point
  // P1424 review (Gemini, Codex): through `useOpenPath`, so a host that opens links in a new tab
  // (P1336's onboarding / prepare embed) gets a new tab here too — `navigate` replaced the host.
  const openPath = useOpenPath();
  const openPoint = () => openPath(detailRoutes.point(point.id, fromProfileId));
  const [userPosition, setUserPosition] = useState<Position>(
    (point.userPosition as Position) ?? null
  );

  // Sync userPosition from prop when it changes (e.g. profile effect reruns after auth resolves)
  // P1369 review: a failed save reverts only if it was the latest click, and to the last SAVED
  // position — not to what showed before that click, which may have been an unsaved click too.
  const clickSeq = useRef(0);
  const savedPosition = useRef<Position>((point.userPosition as Position) ?? null);
  useEffect(() => {
    setUserPosition((point.userPosition as Position) ?? null);
    savedPosition.current = (point.userPosition as Position) ?? null;
  }, [point.userPosition]);

  const baseCounts = useMemo(
    () => toSevenPointCounts(point.positionCounts),
    [point.positionCounts],
  );

  // DB counts already include the user's own position.
  // Only adjust optimistically when position changes from the server-known value.
  const initialPosition = (point.userPosition as PositionType | null) ?? null;
  const counts = useMemo(
    () => adjustPositionCounts(baseCounts, initialPosition, userPosition as PositionType | null),
    [baseCounts, initialPosition, userPosition],
  );

  const handlePositionClick = async (position: Position) => {
    const seq = ++clickSeq.current;
    const newPosition = userPosition === position ? null : position;
    // Only optimistically update for selection; removal waits for dialog confirm
    if (newPosition !== null) {
      setUserPosition(newPosition);
    }
    const landed = await onPositionSelect?.(newPosition);
    if (newPosition === null) return;
    if (landed !== false) savedPosition.current = newPosition;
    else if (seq === clickSeq.current) setUserPosition(savedPosition.current);
  };

  const translated = useTranslated({ kind: 'point', id: point.id }, point.statement);

  return (
    <div className="w-full text-left" data-testid="quoted-point-card">
      {/* Author's position badge - shown above quoted box when available */}
      {/* P1296 item 10 — `flex-wrap` on both rows. The stance badge could not wrap, so in a
          narrow column (a story's points expanded at 320px, or inside a source group) it was
          pushed out to the card's border instead of dropping to its own line. */}
      {point.profileSubjectPosition && (
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 mb-2 text-sm text-foreground">
          <GravatarAvatar
            name={authorName}
            photoUrl={authorAvatarUrl}
            avatarColor={authorAvatarColor}
            size="sm"
            isPledger={authorHasPledged}
            isAgent={quotedIsAgent}
            identityPending={quotedIdentityPending}
            className="!w-5 !h-5 !text-[10px]"
          />
          <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          {/* P1141 amendment: an agent account is named the same way on every surface;
              the raw stored `Agent · {Name}` used to leak through here. */}
          {quotedIsAgent ? (
            <AgentByline name={authorName} />
          ) : (
            <span className="font-medium">{authorName}</span>
          )}
          {!quotedIsAgent && !quotedIdentityPending && authorEarCount !== undefined && authorEarCount > 0 && (
            <span data-testid="ear-badge" className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-1.5 py-0.5">
              <Ear size={14} />
              {authorEarCount}
            </span>
          )}
          <PositionBadge position={point.profileSubjectPosition as PositionType} />
          </span>
        </div>
      )}

      {/* Quoted Point box — changed from <button> to div[role=button] to fix nested button HTML violation.
          P1424: on a list card (`openViaDetails`) the box is NOT a control — no role, tab stop,
          handlers, pointer cursor or hover state — and its own `Details →` opens the point. */}
      <div
        {...(openViaDetails ? {} : {
          role: 'button',
          tabIndex: 0,
          // `stopPropagation` on BOTH handlers, and it is this component's job rather than the
          // caller's. Every surface that expands a story's points wraps them in a card that is
          // itself a control, so an event that reaches the wrapper navigates a second time and
          // the LAST navigation wins — the reader asks for the point and lands on the story.
          //
          // The click path was already safe by accident: both call sites wrap the list in a
          // container with `onClick={e => e.stopPropagation()}`. That container does not handle
          // `onKeyDown`, so keyboard users navigated somewhere mouse users did not, and a test
          // written with `fireEvent.click` is structurally incapable of seeing it. Found by
          // adversarial review 2026-09-04; a container-level fix would have to be repeated at
          // every future call site, so it belongs here.
          onClick: (e: React.MouseEvent) => {
            e.stopPropagation();
            openPoint();
          },
          onKeyDown: (e: React.KeyboardEvent) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              e.stopPropagation();
              openPoint();
            }
          },
        })}
        className={openViaDetails
          ? 'w-full text-left p-3 rounded-lg border border-border bg-muted'
          : 'group/quote w-full text-left p-3 rounded-lg border border-border bg-muted hover:bg-muted/80 hover:border-border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'}
      >
        {/* Two-column layout */}
        <div className="flex items-start gap-3">
          {/* Pin icon column */}
          <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center flex-shrink-0 text-blue-600 dark:text-blue-400">
            <Pin className="w-4 h-4 rotate-45" />
          </div>

          {/* Content column */}
          <div className="flex-1 min-w-0">
            <p id={nameId} lang={translated.lang} className="text-sm text-foreground break-words"><InlineVisibilityIcon visibility={point.visibility} />{' '}{linkifyText(stripHashtags(translated.words, point.tags))}</p>
            <TranslateLine by={translated} here={openViaDetails} />

            {/* P503: Tag pills */}
            {((point.tags?.length ?? 0) > 0 || (point.systemTags?.length ?? 0) > 0) && (
              <TagPills tags={point.tags} systemTags={point.systemTags} context="profile" className="mt-1.5" />
            )}

            {/* Position buttons - show for authenticated users */}
            {currentUserId && (
              <div role="presentation" className="mt-2" onClick={(e) => e.stopPropagation()}>
                <PositionButtons
                  userPosition={userPosition}
                  counts={counts}
                  onPositionClick={handlePositionClick}
                  onClear={onPositionClear}
                  narrow
                />
              </div>
            )}
          </div>
        </div>

        {openViaDetails && <NestedDetailsButton type="point" onOpen={openPoint} describedBy={nameId} />}
      </div>
      {/* Without `openViaDetails` the box is one control: Translate then goes under it. */}
      <TranslateLine by={translated} here={!openViaDetails} />
    </div>
  );
}
