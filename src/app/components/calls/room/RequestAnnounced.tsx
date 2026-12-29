/**
 * @file RequestAnnounced.tsx
 * @description P1857: a request to listen never takes the focus (the person may be typing), so a screen reader is told of
 * it here. The region stands empty during the call and is filled when a request comes: one mounted with its text can go
 * unheard (CallPanelFailed does the same).
 */
import { useLanguage } from '@/i18n/use-language';
import { getFirstName } from '@/app/components/partners/utils';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { incomingRound } from '../use-room-ask';
import type { RoomGame } from '../use-call-listening-wiring';

export function RequestAnnounced({ game, userId }: { game: Pick<RoomGame, 'listening' | 'authorNames'>; userId: string }) {
  useLanguage();
  const round = incomingRound(game.listening, userId);
  return (
    <p role="status" data-testid="request-announced" className="sr-only">
      {round ? LISTENING_GAME_UI.incomingAsk(getFirstName(game.authorNames[round.speakerId] ?? LISTENING_GAME_UI.someone)) : ''}
    </p>
  );
}
