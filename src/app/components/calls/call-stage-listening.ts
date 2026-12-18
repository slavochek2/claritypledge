/**
 * @file call-stage-listening.ts
 * @description What the Listening Game adds to one person's tile (P1725, P1857 D7, D10, D11, D56): the role card from the
 * moment the request is accepted (never while it only waits), the opt-in mark after the name, a ringing bell and a short notice. Asking, accepting and ending are
 * buttons outside the tiles (calls/room/), so a tile starts nothing but the principle.
 */
import { getParticipantCardSide, type CardSide, type ListeningRound } from '@/app/data/call-listening-game';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { getRoleCardSide, type RoleCardId, type RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';

/** P1857 D40: a person's answer to listening rounds. */
export type OptInState = 'in' | 'out' | 'undecided';

export interface CallTileListeningProps {
  optedIn: boolean;
  /** D40: the word on the picture; null until the list of answers has loaded. */
  optIn: OptInState | null;
  /** The viewer's own tile: its opt-in mark is a button. */
  isSelf: boolean;
  /** The card this person wears: both once the request is accepted, none while it waits (D56). */
  cardSide: CardSide | null;
  /** This person rang the bell a moment ago. */
  isRinging: boolean;
  onReviewPrinciple: (() => void) | null;
  /** Short transient line on this tile ("Say why out loud"). */
  notice: string | null;
}

/** Stage-wide inputs that a single tile cannot derive on its own. */
export interface StageListeningExtras {
  onReviewPrinciple?: () => void;
  /** Transient one-line notices keyed by tile identity. */
  notices?: Readonly<Record<string, string>>;
}

export function buildTileListeningProps(
  identity: string,
  listening: ListeningGameState | undefined,
  userId: string | null | undefined,
  extras?: StageListeningExtras,
): CallTileListeningProps | undefined {
  if (!listening?.enabled) return undefined;
  const isSelf = Boolean(userId && identity === userId);
  return {
    optedIn: listening.optedInIds.has(identity),
    optIn: optInState(listening, identity),
    isSelf,
    cardSide: tileCardSide(listening.openRound, identity),
    isRinging: Boolean(listening.activeRound && listening.ringingUserId === identity),
    onReviewPrinciple: isSelf ? extras?.onReviewPrinciple ?? null : null,
    notice: extras?.notices?.[identity] ?? null,
  };
}

/** P1857 D56: a role card shows only once the request is accepted; a request that waits puts nothing on anyone. */
export function tileCardSide(round: ListeningRound | null, identity: string): CardSide | null {
  return round && round.status !== 'pending' ? getParticipantCardSide(round, identity) : null;
}

/** D40: nothing until the list has loaded, so nobody reads "Undecided" for a moment on a reload. */
export function optInState(listening: ListeningGameState, identity: string): OptInState | null {
  if (!listening.rosterLoaded) return null;
  if (listening.optedInIds.has(identity)) return 'in';
  return listening.optedOutIds?.has(identity) ? 'out' : 'undecided';
}

/** The bell: for someone watching a running round, with three or more people in the call. */
export function watcherBell(listening: ListeningGameState | undefined, userId: string | null | undefined, participantCount: number) {
  const active = listening?.enabled ? listening.activeRound : null;
  if (!listening || !active || !userId || participantCount < 3) return null;
  if (userId === active.speakerId || userId === active.listenerId) return null;
  return { busy: listening.busyAction === 'ring', onRing: () => void listening.ring() };
}

/** The two people of a round once it is accepted: their pictures are large (D56). Nothing moves while it only waits. */
export function roundPairIds(round: ListeningRound | null): string[] | undefined {
  return round && round.status !== 'pending' ? [round.speakerId, round.listenerId] : undefined;
}

/**
 * P1857 round 3, D39 and round 4, D56: whose pictures the stage pins for this viewer. Nobody's, until the request is
 * accepted. Then a phone pins the pair for everyone (D3); on a desktop nothing moves for someone else's press: the two
 * people of the round pin it, a watcher never (their line and bell float over the pictures instead, RoomStepCard.tsx).
 */
export function pinnedPairIds(round: ListeningRound | null, userId: string | null | undefined, isDesktop: boolean): string[] | undefined {
  if (!round || !isDesktop) return roundPairIds(round);
  const inRound = round.speakerId === userId || round.listenerId === userId;
  return inRound ? roundPairIds(round) : undefined;
}

/**
 * The call's own words on the cards (D51, founder-approved): each role's own job, the same for everyone who sees it.
 * The printed card and the game page keep their lines (prep/listening-game.ts).
 */
const CALL_JOBS: Record<RoleCardId, string[]> = {
  listener: ['Explain back what they mean.', 'Ask open questions.'],
  speaker: ["Share what's missing.", 'Ask questions to test understanding.'],
};

export function callRoleCardSide(id: RoleCardId): RoleCardSide {
  return { ...getRoleCardSide(id), job: CALL_JOBS[id] } as unknown as RoleCardSide;
}
