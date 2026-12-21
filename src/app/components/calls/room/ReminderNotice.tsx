/**
 * @file ReminderNotice.tsx
 * @description P1857 round 7, D99: a "Remind roles" press in the call's notices, for the few seconds the bell's mark lasts:
 * to the two in the round "{name} reminds you both of your roles.", to everyone else "{name} reminds {A} and {B} of their
 * roles.", to the person who pressed "Reminder sent.". Always mounted, so a screen reader hears it when it comes.
 */
import type { RoomGame } from '../use-call-listening-wiring';
import { firstNameOf, reminderLine } from './remind-roles';

export function ReminderNotice({ game, userId }: { game: Pick<RoomGame, 'listening' | 'authorNames'>; userId: string }) {
  const { activeRound: round, ringingUserId } = game.listening;
  const line = round && round.status === 'active' && ringingUserId ? reminderLine(round, ringingUserId, userId, firstNameOf(game.authorNames)) : null;
  return (
    <div role="status" className="flex max-w-full shrink-0 justify-end empty:hidden">
      {line && <p data-testid="listening-reminder-notice" className="min-w-0 break-words rounded-xl bg-white px-3 py-2.5 text-sm font-semibold text-foreground shadow-xl ring-1 ring-black/10">{line}</p>}
    </div>
  );
}
