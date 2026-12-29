/**
 * @file topic-row.tsx
 * @description P1347's topic row, drawn the same on /topics and in the P1389 close. What differs
 * between the two (the sign-up line, the author line, the stacked layout) is passed in.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { countStars, countVotes } from '@/app/components/shared/count-labels';
import { useState, type ReactNode } from 'react';
import { ChevronDown, Star } from 'lucide-react';
import { GravatarAvatar } from '@/components/ui/gravatar-avatar';
import { MobileTooltip } from '@/app/components/shared/mobile-tooltip';
import { DETAILS_BUTTON_CLASS } from '@/app/components/shared/card-action-classes';
import type { OpenTopic } from '@/app/data/topic-voting';
import { cn } from '@/lib/utils';

const STARS = [1, 2, 3, 4, 5] as const;
/** Title, then one line: stars · average · faces. Phones put that line under the title. */
const ROW_GRID = 'grid grid-cols-1 gap-y-0.5 sm:grid-cols-[minmax(0,1fr)_30rem] sm:items-center sm:gap-x-6';
/** P1414: embedded in a ~600px card column there is no room for the 30rem stars column — keep the phone layout at every width. */
const ROW_STACKED = 'grid grid-cols-1 gap-y-0.5';

export interface TopicRowProps {
  topic: OpenTopic;
  shownRating: number | null;
  canVote: boolean;
  guest: boolean;
  onRate: (topicId: string, rating: number | null) => Promise<boolean>;
}

type TopicRowViewProps = TopicRowProps & {
  stacked?: boolean;
  /** The "Sign up or log in" sentence a signed-out visitor sees after tapping a star. */
  guestSave: ReactNode;
  /** "Added by …" under a community topic's details. */
  authorLine: ReactNode;
};

export function TopicRowView({ topic, shownRating, canVote, guest, onRate, stacked = false, guestSave, authorLine }: TopicRowViewProps) {
  useLanguage();
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // Tapping your current star again takes the rating back.
  const rate = async (r: number) => {
    setFailed(false);
    if (!(await onRate(topic.id, r === shownRating ? null : r))) setFailed(true);
  };

  const result = !failed && canVote && shownRating !== null && topic.ratingCount !== null;
  const hasDetails = !!topic.why || topic.source === 'community';
  // Like point cards: an outlined "Details" at the card's right edge (top right on phones,
  // where the stars line is already full on a 320px screen).
  const detailsButton = (
    <button
      type="button"
      onClick={() => setExpanded((e) => !e)}
      aria-expanded={expanded}
      className={cn(DETAILS_BUTTON_CLASS, 'h-9 px-2.5')}
    >
      {expanded ? t`Less` : t`Details`}
      <ChevronDown aria-hidden className={cn('h-4 w-4 transition-transform', expanded && 'rotate-180')} />
    </button>
  );

  return (
    <li data-testid="topic-row" className={cn(expanded && 'bg-muted/40')}>
      <div className={cn(stacked ? ROW_STACKED : ROW_GRID, 'px-1 py-2', !stacked && 'sm:px-4')}>
        {/* Title, and a "Details" button like on point cards. The title opens the row too. */}
        <div className="flex items-start gap-2">
          <TopicTitle topic={topic} hasDetails={hasDetails} onToggle={() => setExpanded((e) => !e)} />
          {hasDetails && <span className={stacked ? undefined : 'sm:hidden'}>{detailsButton}</span>}
        </div>

        <div className="flex flex-wrap items-center gap-x-1.5 sm:flex-nowrap sm:gap-x-2">
          {(canVote || guest) && <StarPicker topic={topic} shownRating={shownRating} onPick={rate} />}
          {result && <TopicResult topic={topic} />}
          {hasDetails && !stacked && <span className="ml-auto hidden sm:inline-flex">{detailsButton}</span>}
          <RatingNotes guestSave={guestSave} showGuestSave={guest && shownRating !== null} failed={failed} />
        </div>

      </div>

      {expanded && <TopicDetails topic={topic} stacked={stacked} authorLine={authorLine} />}
    </li>
  );
}

/** A title with nothing to open is plain text, not a button that does nothing. */
function TopicTitle({ topic, hasDetails, onToggle }: { topic: OpenTopic; hasDetails: boolean; onToggle: () => void }) {
  useLanguage();
  const TitleTag = hasDetails ? 'button' : 'span';
  return (
    <TitleTag
      {...(hasDetails ? { type: 'button' as const, onClick: onToggle } : {})}
      className="flex min-h-10 flex-1 items-center gap-2 text-left"
    >
      <span className="text-base font-semibold leading-snug text-foreground" data-testid="topic-title">
        {topic.title}
      </span>
      {topic.track === 'online' && (
        <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-xs font-normal text-muted-foreground"><Trans>Online</Trans></span>
      )}
    </TitleTag>
  );
}

function TopicResult({ topic }: { topic: OpenTopic }) {
  useLanguage();
  return (
    <span className="flex items-center gap-1.5 sm:gap-2" data-testid="topic-result">
      <span className="text-sm font-semibold text-foreground" data-testid="topic-average" title={t`Average rating`}>
        {topic.ratingAvg?.toFixed(1)}
      </span>
      <FacePile voters={topic.voters ?? []} total={topic.ratingCount ?? 0} />
    </span>
  );
}

function RatingNotes({ guestSave, showGuestSave, failed }: { guestSave: ReactNode; showGuestSave: boolean; failed: boolean }) {
  useLanguage();
  return (
    <>
      {showGuestSave && (
        <p className="basis-full text-xs text-muted-foreground" data-testid="guest-save">
          {guestSave}
        </p>
      )}
      {failed && (
        <span className="text-sm text-red-600" role="alert">
          <Trans>Not saved. Tap again.</Trans>
        </span>
      )}
    </>
  );
}

function TopicDetails({ topic, stacked, authorLine }: { topic: OpenTopic; stacked: boolean; authorLine: ReactNode }) {
  return (
    <div className={cn('px-1 pb-3', !stacked && 'sm:px-4')} data-testid="topic-details">
      {topic.why && (
        <p className="text-sm text-muted-foreground" data-testid="topic-why">
          {topic.why}
        </p>
      )}
      {topic.source === 'community' && authorLine}
    </div>
  );
}

function StarPicker({ topic, shownRating, onPick }: { topic: OpenTopic; shownRating: number | null; onPick: (rating: number) => void }) {
  useLanguage();
  return (
    <div className="-ml-1.5 flex sm:ml-0" role="radiogroup" aria-label={t`Stars for: ${topic.title}`}>
      {STARS.map((r) => {
        const filled = shownRating !== null && r <= shownRating;
        return (
          <button
            key={r}
            type="button"
            role="radio"
            aria-checked={shownRating === r}
            aria-label={countStars(r)}
            onClick={() => onPick(r)}
            className="flex h-10 w-9 items-center justify-center rounded-md sm:h-11 sm:w-11"
          >
            <Star aria-hidden className={cn('h-6 w-6', filled ? 'fill-blue-600 text-blue-600' : 'text-slate-500')} />
          </button>
        );
      })}
    </div>
  );
}

type Voter = NonNullable<OpenTopic['voters']>[number];

/**
 * Social proof, like the pledger stack on the home page: up to 3 overlapping faces
 * (pledger ring kept, name on hover) and a grey "+N" for everyone else, anonymous
 * voters included. Not a list to click through.
 */
function FacePile({ voters, total }: { voters: Voter[]; total: number }) {
  useLanguage();
  const shown = voters.slice(0, 3);
  const pill = 'relative z-10 h-6 min-w-[1.5rem] items-center justify-center whitespace-nowrap rounded-full border-2 border-background bg-slate-300 px-1.5 text-xs font-medium text-slate-600 sm:h-7';
  const restPhone = total - Math.min(shown.length, 2);
  const restDesk = total - shown.length;
  return (
    <span className="flex items-center -space-x-1.5" aria-label={countVotes(total)} data-testid="topic-voters">
      {shown.map((v, i) => (
        <MobileTooltip key={`${v.slug ?? v.name}-${i}`} content={v.name}>
          <span className={cn('flex rounded-full border-2 border-background', i === 2 && 'hidden sm:flex')}>
            <GravatarAvatar name={v.name} photoUrl={v.avatarUrl ?? undefined} avatarColor={v.avatarColor ?? undefined} isPledger={v.hasPledged} size="sm" className="!h-5 !w-5 !text-[9px] sm:!h-6 sm:!w-6 sm:!text-[10px]" />
          </span>
        </MobileTooltip>
      ))}
      {restPhone > 0 && <span className={cn(pill, 'flex sm:hidden')}>+{restPhone}</span>}
      {restDesk > 0 && <span className={cn(pill, 'hidden sm:flex')}>+{restDesk}</span>}
    </span>
  );
}
