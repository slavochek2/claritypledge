/**
 * @file call-stage-listening.ts
 * @description P1725 (2026-12-02 redesign): pure tile listening-props builder and
 * container-fit tile dimension calculator extracted from CallStage.tsx.
 */
import type { CallTile } from '@/lib/calls/use-call';
import { getRoleCardSide, type RoleCardId, type RoleCardSide } from '@/app/prototypes/events/prep/RoleCards';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { getParticipantCardSide, isRoundCheckRevealed } from '@/app/data/call-listening-game';
import type { CallTileListeningProps } from './call-tile';
import { optedInOthers, soleOptedInOther } from '@/app/hooks/listening-partners';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

function resolveTileCardSide(
  listening: ListeningGameState,
  identity: string,
  isSelf: boolean,
  hasCard: boolean,
) {
  const roundSide = getParticipantCardSide(listening.openRound, identity);
  if (roundSide) return roundSide;
  if (!listening.openRound && isSelf && hasCard && listening.drafting) return 'speaker';
  return null;
}

/** Stage-wide inputs that a single tile cannot derive on its own. */
export interface StageListeningExtras {
  /** Identities of everyone currently in the call (for the 3+ bell rule and "no one else opted in"). */
  participantIds: readonly string[];
  onReviewPrinciple?: () => void;
  /** Transient one-line notices keyed by tile identity. */
  notices?: Readonly<Record<string, string>>;
  showNotice?: (identity: string, text: string) => void;
}

function buildSlideDownAction(
  listening: ListeningGameState,
  userId: string | null | undefined,
  isSelf: boolean,
): { canSlideDown: boolean; onSlideDown?: () => void } {
  const open = listening.openRound;
  const active = listening.activeRound;
  if (!open && listening.drafting && isSelf) {
    return { canSlideDown: true, onSlideDown: listening.cancelDraft };
  }
  if (open?.status === 'pending' && isSelf && open.speakerId === userId) {
    return { canSlideDown: true, onSlideDown: () => void listening.cancelRound(open.id) };
  }
  const openRevealed = open ? isRoundCheckRevealed(open, listening.checksByRound.get(open.id) ?? []) : false;
  const canActiveSlideDown = Boolean(
    active && isSelf && (active.speakerId === userId || (active.listenerId === userId && (openRevealed || listening.isHost))),
  );
  if (canActiveSlideDown && active) {
    // P1767: while your own screen shows the 10/10 view, the strap ends at once, as End round does there.
    if (listening.successShownFor === active.id) return { canSlideDown: true, onSlideDown: () => void listening.endRound(active.id) };
    // UAT 3: ending asks first; the round's panel opens on the confirmation.
    return { canSlideDown: true, onSlideDown: () => listening.askEndRound(active.id) };
  }
  return { canSlideDown: false };
}

function buildIncomingRequest(
  listening: ListeningGameState,
  userId: string | null | undefined,
  isSelf: boolean,
  authorNames: Record<string, string>,
): CallTileListeningProps['incomingRequest'] {
  const open = listening.openRound;
  if (!open || open.status !== 'pending' || !isSelf || open.partnerId !== userId) return null;
  return {
    speakerName: authorNames[open.speakerId] || 'Speaker',
    busy: listening.busyAction !== null,
    onPullUp: () => void listening.accept(open.id),
    // "Say why out loud" follows the round actually becoming declined (use-call-listening-wiring), not this click.
    onNotNow: () => void listening.decline(open.id, LISTENING_GAME_UI.notNowReason),
  };
}

function buildRingAction(
  listening: ListeningGameState,
  identity: string,
  isSelf: boolean,
  participantCount: number,
): CallTileListeningProps['ringAction'] {
  const active = listening.activeRound;
  if (!active || !isSelf || participantCount < 3) return null;
  if (identity === active.speakerId || identity === active.listenerId) return null;
  return { busy: listening.busyAction === 'ring', onRing: () => void listening.ring() };
}

/** Pull your own card up: start a draft (with the only possible listener already picked), or say no one else here has opted in. */
function buildStartAction(listening: ListeningGameState, identity: string, extras: StageListeningExtras | undefined) {
  const participantIds = extras?.participantIds ?? [];
  return () => {
    if (participantIds.length > 0 && optedInOthers(listening.optedInIds, identity, participantIds).length === 0) {
      extras?.showNotice?.(identity, LISTENING_GAME_UI.nobodyElseOptedIn);
      return;
    }
    const sole = soleOptedInOther(listening.optedInIds, identity, participantIds);
    if (sole) listening.openDraft({ partnerId: sole });
    else listening.openDraft();
  };
}

/** Opted in: the principle icon shows unless you are drafting or answering an incoming request (Not now is there). */
function principleBesideCard(listening: ListeningGameState, userId: string | null | undefined): boolean {
  if (listening.drafting) return false;
  const open = listening.openRound;
  return !(open && open.status === 'pending' && open.partnerId === userId);
}

/** Tiles to choose from while drafting. The only possible listener, already picked, is no choice (P1767). */
function canPickTile(listening: ListeningGameState, identity: string, userId: string | null | undefined, participantIds: readonly string[]): boolean {
  if (listening.openRound || !listening.drafting || identity === userId || !listening.optedInIds.has(identity)) return false;
  const pickedSole = listening.draftPartnerId === identity && soleOptedInOther(listening.optedInIds, userId, participantIds) === identity;
  return !pickedSole;
}

/** The picked person still counts only while here and opted in: the draft keeps a pick that left, and asks again. */
function pickStillHere(listening: ListeningGameState, userId: string | null | undefined, participantIds: readonly string[]): boolean {
  const pick = listening.draftPartnerId;
  return pick !== null && optedInOthers(listening.optedInIds, userId, participantIds).includes(pick);
}

function buildPartnerSelection(listening: ListeningGameState, identity: string, canSelectAsPartner: boolean, partnerPicked: boolean) {
  return {
    canSelectAsPartner,
    isSelectedPartner: canSelectAsPartner && listening.draftPartnerId === identity,
    partnerPicked,
    onSelectPartner: canSelectAsPartner ? () => listening.selectDraftPartner(listening.draftPartnerId === identity ? null : identity) : undefined,
  };
}

/**
 * The room actions a tile carries (UAT round 2): the principle on your own tile, a short notice. Not opted in: the
 * principle is the tile's main action. Opted in: a small icon in your tile's corner at every moment except your own
 * draft, so you can review it or opt out during the call, a round you are in included (opting out ends it; a
 * Listener who has not yet answered cannot end it any other way). An incoming request has Not now instead.
 */
function buildRoomTileExtras(identity: string, isSelf: boolean, principleOpen: boolean, extras: StageListeningExtras | undefined) {
  return {
    onReviewPrinciple: isSelf && principleOpen ? extras?.onReviewPrinciple ?? null : null,
    notice: extras?.notices?.[identity] ?? null,
  };
}

export function buildTileListeningProps(
  tile: CallTile,
  listening: ListeningGameState | undefined,
  userId: string | null | undefined,
  authorNames: Record<string, string>,
  compactPinned: boolean,
  extras?: StageListeningExtras,
): CallTileListeningProps | undefined {
  if (!listening?.enabled) return undefined;
  const hasCard = listening.optedInIds.has(tile.identity);
  const isSelf = Boolean(userId && tile.identity === userId);
  const canSlideUp = Boolean(!listening.openRound && !listening.drafting && isSelf && hasCard);
  const canSelectAsPartner = canPickTile(listening, tile.identity, userId, extras?.participantIds ?? []);
  return {
    hasCard,
    cardSide: resolveTileCardSide(listening, tile.identity, isSelf, hasCard),
    isSelf,
    canSlideUp,
    onSlideUp: canSlideUp ? buildStartAction(listening, tile.identity, extras) : undefined,
    ...buildSlideDownAction(listening, userId, isSelf),
    ...buildPartnerSelection(listening, tile.identity, canSelectAsPartner, pickStillHere(listening, userId, extras?.participantIds ?? [])),
    incomingRequest: buildIncomingRequest(listening, userId, isSelf, authorNames),
    isRinging: Boolean(listening.activeRound && listening.ringingUserId === tile.identity),
    ringAction: buildRingAction(listening, tile.identity, isSelf, extras?.participantIds.length ?? 0),
    ...buildRoomTileExtras(tile.identity, isSelf, !hasCard || principleBesideCard(listening, userId), extras),
    roundOpen: Boolean(listening.openRound),
    hideIdleCard: Boolean(listening.activeRound),
    compactPinned,
  };
}

function fitTileSize(availW: number, availH: number, cols: number, rows: number, gap: number) {
  const safeW = Math.max(120, availW);
  const safeH = Math.max(72, availH);
  const maxTileW = (safeW - (cols - 1) * gap) / cols;
  const maxTileH = (safeH - (rows - 1) * gap) / rows;
  const width = Math.max(88, Math.floor(Math.min(maxTileW, maxTileH * (16 / 9))));
  return { width, height: Math.max(56, Math.floor(width * (9 / 16))) };
}

function resolveStageInnerBounds(stageW: number, stageH: number, isDesktop: boolean, compactStage: boolean, totalPages: number) {
  // Gap and padding match the stage's classes: compact 'gap-1.5 p-2', else 'gap-2 p-2 sm:gap-3 sm:p-4'.
  const gap = compactStage ? 6 : isDesktop ? 12 : 8;
  const pad = compactStage || !isDesktop ? 8 : 16;
  const navH = !compactStage && totalPages > 1 ? 48 : 0;
  const measured = stageW > 0 && stageH > 0;
  // AC 242 (short landscape): once measured, the tiles fit the real space; the floors only shape the first render.
  // A floor here made a phone on its side (stage 108px tall) lay out 139px tiles under the bar and the drawer.
  if (measured) return { gap, innerW: Math.max(1, stageW - pad * 2), innerH: Math.max(1, stageH - pad * 2 - navH) };
  return { gap, innerW: Math.max(240, (isDesktop ? 900 : 360) - pad * 2), innerH: Math.max(140, (isDesktop ? 560 : 420) - pad * 2 - navH) };
}

export function computeGroupStageLayout(opts: {
  /** Height taken by something else in the stage (the compact bell), kept out of the tiles. */
  reserveH?: number;
  /** Width kept clear on EACH side of the centred tiles (the compact bell in the corner). */
  reserveSideW?: number;
  /** A short stage puts the pair side by side whatever the breakpoint (a narrow window or phone on its side). */
  pairSideBySide?: boolean;
  stageW: number;
  stageH: number;
  isDesktop: boolean;
  compactStage: boolean;
  pinnedCount: number;
  visibleCount: number;
  maxCols: number;
  numRows: number;
  totalPages: number;
}) {
  const { stageW, stageH, isDesktop, compactStage, pinnedCount, visibleCount, maxCols, numRows, totalPages } = opts;
  const { gap, innerW: stageInnerW, innerH: stageInnerH } = resolveStageInnerBounds(stageW, stageH, isDesktop, compactStage, totalPages);
  const innerW = Math.max(1, stageInnerW - 2 * (opts.reserveSideW ?? 0));
  const innerH = Math.max(1, stageInnerH - (opts.reserveH ?? 0));
  const hasPinned = pinnedCount > 0;
  const hasGrid = visibleCount > 0;
  const pinnedBandH = hasPinned ? (hasGrid ? Math.floor((innerH - gap) * 0.62) : innerH) : 0;
  const gridBandH = hasGrid ? (hasPinned ? Math.max(88, innerH - pinnedBandH - gap) : innerH) : 0;
  const sideBySide = isDesktop || Boolean(opts.pairSideBySide);
  const pinnedCols = pinnedCount > 1 && sideBySide ? 2 : 1;
  const pinnedRows = pinnedCount > 1 && !sideBySide ? 2 : 1;

  return {
    pinnedDim: hasPinned ? fitTileSize(innerW, pinnedBandH, pinnedCols, pinnedRows, gap) : null,
    gridDim: hasGrid ? fitTileSize(innerW, gridBandH, maxCols, numRows, gap) : null,
  };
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
