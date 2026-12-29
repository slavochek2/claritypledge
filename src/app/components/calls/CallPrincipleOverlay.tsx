/**
 * @file CallPrincipleOverlay.tsx
 * @description P1725 + P1776: the principle page from a call: an event's people, or this chat's members.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import type { ScreenModel } from './call-screen-model';
import type { useCallListeningWiring } from './use-call-listening-wiring';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { EventRoomPrincipleOverlay } from './EventRoomPrincipleOverlay';

type Game = ReturnType<typeof useCallListeningWiring>;

function incomingRequesterName(game: Game, userId: string): string | null {
  const open = game.listening.openRound;
  if (!open || open.status !== 'pending' || open.partnerId !== userId) return null;
  return game.authorNames[open.speakerId] || t`Someone`;
}

export function CallPrincipleOverlay({ isEventCall, model, game, userId }: { isEventCall: boolean; model: ScreenModel; game: Game; userId: string }) {
  useLanguage();
  // Round 2, D23: opened by Accept, the page is about that request: no bell line, and Opt in says it also accepts.
  // Round 3, D40: opened by the ask button, Opt in says it also sends the request.
  const fromAccept = game.ask.openedForAccept;
  return (
    <EventRoomPrincipleOverlay
      open={game.principleOpen}
      eventId={isEventCall ? model.chat?.event?.id ?? null : null}
      chatConversationId={isEventCall ? null : model.conversationId}
      selfOptedIn={game.listening.selfOptedIn}
      optedInIds={game.listening.optedInIds}
      rosterLoaded={game.listening.rosterLoaded}
      incomingRequestFrom={fromAccept ? null : incomingRequesterName(game, userId)}
      optInLabel={fromAccept ? LISTENING_GAME_UI.optInAndListen : game.ask.openedForAsk ? LISTENING_GAME_UI.optInAndAsk : undefined}
      callName={model.name}
      onClose={() => game.setPrincipleOpen(false)}
      onSelectChoice={game.ask.choosePrinciple}
      onJumpToRequest={() => { game.setPrincipleOpen(false); if (game.openRoundThreadId) game.openThreadInCall(game.openRoundThreadId); }}
    />
  );
}
