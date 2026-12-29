/**
 * @file hidden-controls-model.ts
 * @description P1909: when a phone's call offers to hide its controls (section 4). P1957 (founder): and when they stay
 * hidden. Nothing that is only said ends it, or full screen with it: a message stands over the picture (SAID_OVER in
 * room-style.ts). Only what asks for an answer whose buttons are among the hidden controls brings them back.
 */
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ScreenModel } from '../call-screen-model';
import type { RoomGame } from '../use-call-listening-wiring';

export interface CallNow {
  ctx: Pick<CallContextValue, 'call'> & { direct?: { incoming?: unknown } };
  model: Pick<ScreenModel, 'mode' | 'message'>;
  game: Pick<RoomGame, 'listening' | 'over' | 'principleOpen'>;
  userId: string;
  /** A phone's layout, used by touch. */
  onPhone: boolean;
  /** Something is open over the call. */
  panelOpen: boolean;
  /** The choice before a request of your own is on screen. */
  choiceShown: boolean;
  /** Somebody waits to be let in, and you are the host. */
  waiting: boolean;
}

/** A round or a request, whoever's, its result still on screen, or the choice before one. */
const listening = ({ game, choiceShown }: CallNow) => game.listening.openRound !== null || Boolean(game.over) || game.listening.drafting || choiceShown;

const needsYou = (now: CallNow, asks: boolean) => asks || now.waiting || now.panelOpen || now.game.principleOpen || Boolean(now.ctx.direct?.incoming);

/** In the call and connected: it is not offered while the call rings, connects, reconnects or is over. */
const connected = ({ model, ctx }: CallNow) => (model.mode === 'direct' || model.mode === 'group') && ctx.call.status === 'in-call';

/** A tap may hide: a phone, a call that runs, and nothing that needs the person. Whether a picture is on the stage and the
 *  Call activity list is closed, the parts themselves say (use-hidden-controls.ts). */
export const mayHide = (now: CallNow): boolean => now.onPhone && connected(now) && !needsYou(now, listening(now));

/** The same, but two others' round asks nothing of you. */
const listeningYou = (now: CallNow) => {
  const { openRound } = now.game.listening;
  const others = openRound !== null && openRound.speakerId !== now.userId && openRound.listenerId !== now.userId;
  return listening(others ? { ...now, game: { ...now.game, listening: { ...now.game.listening, openRound: null } } } : now);
};

/** Hidden, they stay so while the call is up: also while it reconnects, and while the pictures are gone for a moment. */
export const mayStayHidden = (now: CallNow): boolean =>
  now.onPhone && (now.ctx.call.status === 'in-call' || now.ctx.call.status === 'reconnecting') && !needsYou(now, listeningYou(now));
