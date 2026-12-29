/**
 * @file RemindRolesButton.tsx
 * @description P1857 round 7, D99: "Remind roles" with the bell, for anyone in the call while a round runs. Never filled
 * (D19): blue-bordered on the line under the top bar, and `quiet` in the round's own header, blue text without a border like
 * End round (D120), so nothing there competes with Submit. Its hint shows on hover and on keyboard focus; after a press it rests for 10 seconds, still shown and
 * still focusable (`aria-disabled`), so the hint stays readable. `iconBelowLg`: on a phone's line it is the bell alone.
 */
import { useLanguage } from '@/i18n/use-language';
import { Bell } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MobileTooltip } from '@/app/components/shared/mobile-tooltip';
import { cn } from '@/lib/utils';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI, TEXT_BUTTON } from '@/app/pages/chat/call/call-listening-copy';
import { useListeningGameContext } from '@/app/pages/chat/call/ListeningGameContext';
import { REMIND_REST_MS, firstNameOf, remindHint, setRemindRest, useRemindResting } from './remind-roles';

export function RemindRolesButton({ game, round, viewerId, authorNames, iconBelowLg = false, quiet = false }: {
  game: Pick<ListeningGameState, 'ring'>;
  round: ListeningRound;
  viewerId: string;
  authorNames: Record<string, string>;
  iconBelowLg?: boolean;
  quiet?: boolean;
}) {
  useLanguage();
  const resting = useRemindResting();
  const hint = remindHint(round, viewerId, firstNameOf(authorNames));
  const press = () => {
    if (resting) return;
    setRemindRest(Date.now() + REMIND_REST_MS);
    void game.ring();
  };
  return (
    <MobileTooltip content={hint}>
      <Button
        type="button"
        variant={quiet ? 'ghost' : 'outline'}
        size="sm"
        data-testid="remind-roles"
        data-resting={resting ? '' : undefined}
        aria-disabled={resting || undefined}
        onClick={press}
        className={cn('h-10 min-h-10 shrink-0 gap-1.5 px-3 text-sm', iconBelowLg && 'max-lg:w-10 max-lg:px-0', quiet && cn('px-2', TEXT_BUTTON), resting && 'cursor-not-allowed opacity-50')}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        <span className={cn(iconBelowLg && 'max-lg:sr-only')}>{LISTENING_GAME_UI.remindRoles}</span>
      </Button>
    </MobileTooltip>
  );
}

/** Round 7, D99: in a round's panel, anyone with the round open reaches "Remind roles" while that round runs, the speaker and
 *  listener included; a past round's panel, or one before it starts, has none. */
export function RoundRemindRoles({ round, viewerId, liveGame }: { round: ListeningRound; viewerId: string; liveGame: ListeningGameState | null }) {
  const authorNames = useListeningGameContext()?.authorNames ?? {};
  if (!liveGame || round.status !== 'active' || liveGame.activeRound?.id !== round.id) return null;
  return <RemindRolesButton game={liveGame} round={round} viewerId={viewerId} authorNames={authorNames} quiet />;
}
