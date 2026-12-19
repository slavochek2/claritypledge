/**
 * @file NotNowNotice.tsx
 * @description P1857 D81: "{name}: not now", for a few seconds, where the call's other notices stand. Nothing to press.
 */
import { useNotNowLine } from './use-not-now';
import type { RoomGame } from '../use-call-listening-wiring';

export function NotNowNotice({ game, userId }: { game: Pick<RoomGame, 'listening' | 'authorNames'>; userId: string }) {
  const line = useNotNowLine(game.listening.rounds, userId, game.authorNames);
  return (
    // Always there, so a screen reader hears the line when it comes.
    <div role="status" className="flex max-w-full shrink-0 justify-end empty:hidden">
      {line && <p data-testid="listening-not-now-notice" className="min-w-0 break-words rounded-xl bg-white px-3 py-2.5 text-sm font-semibold text-foreground shadow-xl ring-1 ring-black/10">{line}</p>}
    </div>
  );
}
