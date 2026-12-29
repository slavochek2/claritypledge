/**
 * @file ListeningRoundLineRow.tsx
 * @description P1725: single-line entry in the event chat for a listening round
 * ("{starter} started a listening round with {partner}"). Clicking opens its thread,
 * where the request, 0-10 answers, reveal and journey live.
 * UAT round 2: a round about a point shows once in chat. The line hides only once the point card
 * carries this round's result (the card then has the score and its own Open); until then (pending,
 * before the reveal, declined or cancelled, or the point not loaded) the line is the record.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { ChevronRight, Sparkles } from 'lucide-react';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { parseListeningRoundLine, type ListeningCheck, type ListeningRound, type PointListeningSummary } from '@/app/data/call-listening-game';
import { markRoundRoot } from './known-round-roots';
import { messageTime } from '../chat-view-model';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { useContext } from 'react';
import { PointListeningSummariesContext, useListeningGameContext } from './ListeningGameContext';

interface Props {
  id: string;
  body: string | null;
  authorId: string | null;
  authors: Record<string, ChatAuthor>;
  createdAt: string;
  onOpen: () => void;
}

function roundLineBadge(liveRound: ListeningRound | null, checks: ListeningCheck[]): string | null {
  if (liveRound?.status === 'active') return LISTENING_GAME_UI.roundActiveBadge;
  if (liveRound?.status === 'pending') return LISTENING_GAME_UI.roundPendingBadge;
  if (liveRound && liveRound.speakerSlider !== null && liveRound.listenerSlider !== null) {
    return `${Math.min(liveRound.speakerSlider, liveRound.listenerSlider)}/10`;
  }
  const lastRevealed = [...checks].reverse().find((c) => c.revealedAt !== null);
  return lastRevealed?.verifiedUnderstanding != null ? `${lastRevealed.verifiedUnderstanding}/10` : null;
}

type LiveGame = NonNullable<ReturnType<typeof useListeningGameContext>>['game'];

type PointSummaries = Record<string, PointListeningSummary[]> | undefined;

/** What the line says, and whether it shows at all: a point round hides once its point card shows this round's result. */
function resolveRoundLine(body: string | null, authorId: string | null, authors: Record<string, ChatAuthor>, game: LiveGame | null | undefined, summariesByPoint: PointSummaries) {
  const parsed = parseListeningRoundLine(body);
  const liveRound = (parsed && game?.rounds.find((r) => r.id === parsed.roundId)) || null;
  const checks = (liveRound && game?.checksByRound.get(liveRound.id)) || [];
  const onPointCard = Boolean(parsed?.pointId && summariesByPoint?.[parsed.pointId]?.some((s) => s.roundId === parsed.roundId));
  return {
    hidden: onPointCard,
    ...lineNames(parsed?.starterId ?? authorId, parsed?.partnerId ?? null, authors),
    badge: roundLineBadge(liveRound, checks),
  };
}

function lineNames(starterId: string | null, partnerId: string | null, authors: Record<string, ChatAuthor>) {
  return {
    starterName: (starterId && authors[starterId]?.name) || t`Someone`,
    partnerName: (partnerId && authors[partnerId]?.name) || t`a participant`,
  };
}

export function ListeningRoundLineRow({ id, body, authorId, authors, createdAt, onOpen }: Props) {
  useLanguage();
  const game = useListeningGameContext()?.game;
  const summariesByPoint = useContext(PointListeningSummariesContext)?.summariesByPoint;
  const { hidden, starterName, partnerName, badge } = resolveRoundLine(body, authorId, authors, game, summariesByPoint);
  if (hidden) return null;

  return (
    <li data-msg={id} data-testid="listening-round-line" className="flex justify-center px-2 py-1.5">
      <button
        type="button"
        onClick={() => { markRoundRoot(id); onOpen(); }}
        data-testid="listening-round-line-open"
        className="inline-flex min-h-10 max-w-full items-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-left text-[13px] text-foreground transition-colors hover:bg-blue-100/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-600" aria-hidden="true" />
        <span className="min-w-0 truncate font-medium">{LISTENING_GAME_UI.mainChatLine(starterName, partnerName)}</span>
        {badge && (
          <span className="shrink-0 rounded-full bg-blue-600 px-2 py-0.5 text-[11px] font-semibold text-white">
            {badge}
          </span>
        )}
        <span className="shrink-0 text-xs text-muted-foreground">{messageTime(createdAt)}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
      </button>
    </li>
  );
}
