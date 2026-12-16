/**
 * @file call-stage-listening.ts
 * @description What the Listening Game adds to one person's tile (P1725, P1857 D7, D10, D11): the role card from the
 * moment of the ask, the opt-in mark after the name, a ringing bell and a short notice. Asking, accepting and ending are
 * buttons outside the tiles (calls/room/), so a tile starts nothing but the principle.
 */
import { getParticipantCardSide, type CardSide, type ListeningRound } from '@/app/data/call-listening-game';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { getRoleCardSide, type RoleCardId, type RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';

export interface CallTileListeningProps {
  optedIn: boolean;
  /** The viewer's own tile: its opt-in mark is a button. */
  isSelf: boolean;
  /** The card this person wears: the Speaker's from the ask, both after the yes. */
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
    isSelf,
    cardSide: getParticipantCardSide(listening.openRound, identity),
    isRinging: Boolean(listening.activeRound && listening.ringingUserId === identity),
    onReviewPrinciple: isSelf ? extras?.onReviewPrinciple ?? null : null,
    notice: extras?.notices?.[identity] ?? null,
  };
}

/** The bell: for someone watching a running round, with three or more people in the call. */
export function watcherBell(listening: ListeningGameState | undefined, userId: string | null | undefined, participantCount: number) {
  const active = listening?.enabled ? listening.activeRound : null;
  if (!listening || !active || !userId || participantCount < 3) return null;
  if (userId === active.speakerId || userId === active.listenerId) return null;
  return { busy: listening.busyAction === 'ring', onRing: () => void listening.ring() };
}

/** The two people of a round, from the ask on: their pictures stay large (D3). */
export function roundPairIds(round: ListeningRound | null): string[] | undefined {
  return round ? [round.speakerId, round.status === 'pending' ? round.partnerId : round.listenerId] : undefined;
}

/**
 * P1767 (founder, after the third live test): in a call the screen already asks the Speaker's question, so the
 * Listener's card gives the Speaker the next step instead. The printed card and the game page keep the question.
 */
const CALL_LISTENER_JOB = ["Explain what's missing.", 'Ask questions to test understanding.'];

export function callRoleCardSide(id: RoleCardId): RoleCardSide {
  const side = getRoleCardSide(id);
  return id === 'listener' ? { ...side, job: CALL_LISTENER_JOB } as unknown as RoleCardSide : side;
}
