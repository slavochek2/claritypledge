/**
 * @file hidden-controls-model.ts
 * @description P1909: when a phone's call offers to hide its controls (section 4), and the names of what brings them back
 * when it begins (section 3). What says so itself, a line under the pictures or the plan notice, is not here:
 * hidden-controls-context.ts.
 */
import type { CallContextValue } from '@/app/contexts/call-context';
import { peopleOfCall } from '@/app/contexts/who-transcribes';
import type { UsageWarning } from '@/app/components/plans/plan-usage-warning';
import type { ScreenModel } from '../call-screen-model';
import type { RoomGame } from '../use-call-listening-wiring';

export interface CallNow {
  ctx: Pick<CallContextValue, 'call' | 'live' | 'recording' | 'breakouts'> & { direct?: { incoming?: unknown } };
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
  /** The last seconds of the breakout room you are in (P1908). */
  roomEnding: boolean;
}

/** A round or a request, whoever's, its result still on screen, or the choice before one. */
const listening = ({ game, choiceShown }: CallNow) => game.listening.openRound !== null || Boolean(game.over) || game.listening.drafting || choiceShown;

const needsYou = (now: CallNow) => listening(now) || now.waiting || now.panelOpen || now.game.principleOpen || Boolean(now.ctx.direct?.incoming);

/** In the call and connected: ringing, connecting, reconnecting and every end have words only in what would be hidden. */
const connected = ({ model, ctx }: CallNow) => (model.mode === 'direct' || model.mode === 'group') && ctx.call.status === 'in-call';

/** A tap may hide: a phone, a call that runs, and nothing that needs the person. Whether a picture is on the stage and the
 *  Call activity list is closed, the parts themselves say (use-hidden-controls.ts). */
export const mayHide = (now: CallNow): boolean => now.onPhone && connected(now) && !needsYou(now);

/** Who in the call, besides you, transcribes it, in whichever room. */
function transcribers({ ctx, userId }: CallNow) {
  const people = peopleOfCall(ctx.call.tiles, ctx.breakouts);
  return (ctx.live?.recordingIds ?? []).filter((id) => id !== userId && people.some((p) => p.id === id)).map((id) => `transcribes:${id}`);
}

/** `warning`: the transcribing mark's own warning, or null. */
export function whatBegins(now: CallNow, warning: string | null, limits: readonly UsageWarning[]): string[] {
  const { snapshot } = now.ctx.recording ?? {};
  return [
    ...transcribers(now),
    ...(snapshot?.live ? [`recording:${snapshot.live.recordingId}`] : []),
    ...(snapshot?.mine.kind === 'countdown' ? ['countdown'] : []),
    ...(warning ? [`transcript:${warning}`] : []),
    ...(now.roomEnding ? ['room-ending'] : []),
    ...(now.model.mode === 'direct' && now.model.message ? ['alone'] : []),
    ...(limits.some((l) => l.userId === now.userId) ? ['limit'] : []),
  ];
}
