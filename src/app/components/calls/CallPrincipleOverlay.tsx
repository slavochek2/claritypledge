/**
 * @file CallPrincipleOverlay.tsx
 * @description P1725 + P1776: the principle page from a call: an event's people, or this chat's members.
 */
import type { ScreenModel } from './call-screen-model';
import type { useCallListeningWiring } from './use-call-listening-wiring';
import { EventRoomPrincipleOverlay } from './EventRoomPrincipleOverlay';

type Game = ReturnType<typeof useCallListeningWiring>;

function incomingRequesterName(game: Game, userId: string): string | null {
  const open = game.listening.openRound;
  if (!open || open.status !== 'pending' || open.partnerId !== userId) return null;
  return game.authorNames[open.speakerId] || 'Someone';
}

export function CallPrincipleOverlay({ isEventCall, model, game, userId }: { isEventCall: boolean; model: ScreenModel; game: Game; userId: string }) {
  return (
    <EventRoomPrincipleOverlay
      open={game.principleOpen}
      eventId={isEventCall ? model.chat?.event?.id ?? null : null}
      chatConversationId={isEventCall ? null : model.conversationId}
      selfOptedIn={game.listening.selfOptedIn}
      optedInIds={game.listening.optedInIds}
      rosterLoaded={game.listening.rosterLoaded}
      incomingRequestFrom={incomingRequesterName(game, userId)}
      callName={model.name}
      onClose={() => game.setPrincipleOpen(false)}
      onSelectChoice={game.listening.setOptInChoice}
      onJumpToRequest={() => { game.setPrincipleOpen(false); if (game.openRoundThreadId) game.openThreadInCall(game.openRoundThreadId); }}
    />
  );
}
