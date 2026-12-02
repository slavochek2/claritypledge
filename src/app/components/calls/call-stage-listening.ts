/**
 * @file call-stage-listening.ts
 * @description P1725 (2026-12-02 redesign): pure tile listening-props builder and
 * container-fit tile dimension calculator extracted from CallStage.tsx.
 */
import type { CallTile } from '@/lib/calls/use-call';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import { getParticipantCardSide, isRoundCheckRevealed } from '@/app/data/call-listening-game';
import type { CallTileListeningProps } from './call-tile';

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

function buildSlideDownAction(
  listening: ListeningGameState,
  userId: string | null | undefined,
  isSelf: boolean,
): { canSlideDown: boolean; onSlideDown?: () => void; showCardCancel: boolean; onCardCancel?: () => void } {
  const open = listening.openRound;
  const active = listening.activeRound;
  const isDraftSpeaker = Boolean(!open && listening.drafting && isSelf);
  const isPendingSpeaker = Boolean(open?.status === 'pending' && isSelf && open.speakerId === userId);
  if (isDraftSpeaker) {
    return { canSlideDown: true, onSlideDown: listening.cancelDraft, showCardCancel: true, onCardCancel: listening.cancelDraft };
  }
  if (isPendingSpeaker && open) {
    const cancel = () => void listening.cancelRound(open.id);
    return { canSlideDown: true, onSlideDown: cancel, showCardCancel: true, onCardCancel: cancel };
  }
  const openRevealed = open ? isRoundCheckRevealed(open, listening.checksByRound.get(open.id) ?? []) : false;
  const canActiveSlideDown = Boolean(
    active && isSelf && (active.speakerId === userId || (active.listenerId === userId && (openRevealed || listening.isHost))),
  );
  if (canActiveSlideDown && active) {
    return { canSlideDown: true, onSlideDown: () => void listening.endRound(active.id), showCardCancel: false };
  }
  return { canSlideDown: false, showCardCancel: false };
}

function buildIncomingRequest(
  listening: ListeningGameState,
  userId: string | null | undefined,
  isSelf: boolean,
  authorNames: Record<string, string>,
  onOpenRoundThread?: (rootId: string) => void,
): CallTileListeningProps['incomingRequest'] {
  const open = listening.openRound;
  if (!open || open.status !== 'pending' || !isSelf || open.partnerId !== userId) return null;
  return {
    speakerName: authorNames[open.speakerId] || 'Speaker',
    busy: listening.busyAction !== null,
    onAccept: () => void listening.accept(open.id),
    onDecline: () => {
      listening.openDeclineForm();
      if (open.threadRootId) onOpenRoundThread?.(open.threadRootId);
    },
    onOpenRespond: () => {
      if (open.threadRootId) onOpenRoundThread?.(open.threadRootId);
    },
  };
}

export function buildTileListeningProps(
  tile: CallTile,
  listening: ListeningGameState | undefined,
  userId: string | null | undefined,
  authorNames: Record<string, string>,
  onOpenRoundThread: ((rootId: string) => void) | undefined,
  compactPinned: boolean,
): CallTileListeningProps | undefined {
  if (!listening?.enabled) return undefined;
  const hasCard = listening.optedInIds.has(tile.identity);
  const isSelf = Boolean(userId && tile.identity === userId);
  const cardSide = resolveTileCardSide(listening, tile.identity, isSelf, hasCard);
  const canSlideUp = Boolean(!listening.openRound && !listening.drafting && isSelf && hasCard);
  const slideDown = buildSlideDownAction(listening, userId, isSelf);
  const canSelectAsPartner = Boolean(!listening.openRound && listening.drafting && !isSelf && hasCard);

  return {
    hasCard,
    cardSide,
    canSlideUp,
    onSlideUp: canSlideUp ? () => listening.openDraft() : undefined,
    ...slideDown,
    canSelectAsPartner,
    isSelectedPartner: Boolean(canSelectAsPartner && listening.draftPartnerId === tile.identity),
    onSelectPartner: canSelectAsPartner ? () => listening.selectDraftPartner(tile.identity) : undefined,
    incomingRequest: buildIncomingRequest(listening, userId, isSelf, authorNames, onOpenRoundThread),
    isRinging: Boolean(listening.activeRound && listening.ringingUserId === tile.identity),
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
  const gap = isDesktop ? 12 : 8;
  const pad = isDesktop ? 16 : 8;
  const navH = !compactStage && totalPages > 1 ? 48 : 0;
  const measured = stageW > 0 && stageH > 0;
  const innerW = Math.max(240, (measured ? stageW : isDesktop ? 900 : 360) - pad * 2);
  const innerH = Math.max(140, (measured ? stageH : isDesktop ? 560 : 420) - pad * 2 - navH);
  return { gap, innerW, innerH };
}

export function computeGroupStageLayout(opts: {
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
  const { gap, innerW, innerH } = resolveStageInnerBounds(stageW, stageH, isDesktop, compactStage, totalPages);
  const hasPinned = pinnedCount > 0;
  const hasGrid = visibleCount > 0;
  const pinnedBandH = hasPinned ? (hasGrid ? Math.floor((innerH - gap) * 0.62) : innerH) : 0;
  const gridBandH = hasGrid ? (hasPinned ? Math.max(88, innerH - pinnedBandH - gap) : innerH) : 0;
  const pinnedCols = pinnedCount > 1 && isDesktop ? 2 : 1;
  const pinnedRows = pinnedCount > 1 && !isDesktop ? 2 : 1;

  return {
    pinnedDim: hasPinned ? fitTileSize(innerW, pinnedBandH, pinnedCols, pinnedRows, gap) : null,
    gridDim: hasGrid ? fitTileSize(innerW, gridBandH, maxCols, numRows, gap) : null,
  };
}
