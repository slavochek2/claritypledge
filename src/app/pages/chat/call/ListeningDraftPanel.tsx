/**
 * @file ListeningDraftPanel.tsx
 * @description P1725 (2026-12-02 redesign): Speaker's local draft panel inside the call side panel
 * (mini-/live look). Lets the Speaker pick:
 * 1) an opted-in partner (chip list synchronized with highlighted video tiles, reaching off-page & 320px users),
 * 2) an optional Point or Story (same eligibility predicate as server lg_start_round), and
 * 3) their sealed 0-10 rating (ComprehensionRatingCard) — submitting creates the pending request.
 */
import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { listEligibleRoundTopics, type EligibleRoundTopic } from '@/app/data/call-listening-game';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

interface Props {
  conversationId: string;
  userId: string;
  game: ListeningGameState;
  tiles: readonly CallTile[];
  authorNames: Record<string, string>;
  onBackToChat: () => void;
  onClose?: () => void;
}

export function ListeningDraftPanel({
  conversationId,
  userId,
  game,
  tiles,
  authorNames,
  onBackToChat,
  onClose,
}: Props) {
  const [topics, setTopics] = useState<EligibleRoundTopic[]>([]);
  const [topicsLoading, setTopicsLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setTopicsLoading(true);
    void listEligibleRoundTopics(conversationId, userId)
      .then((list) => {
        if (alive) setTopics(list);
      })
      .catch(() => {
        if (alive) setTopics([]);
      })
      .finally(() => {
        if (alive) setTopicsLoading(false);
      });
    return () => { alive = false; };
  }, [conversationId, userId]);

  const partners = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tiles) {
      if (t.identity !== userId && game.optedInIds.has(t.identity)) {
        map.set(t.identity, authorNames[t.identity] || t.name);
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [tiles, userId, game.optedInIds, authorNames]);

  const selectedPartner = partners.find((p) => p.id === game.draftPartnerId) ?? null;
  const hasPoint = Boolean(game.draftPointId);

  return (
    <div
      data-testid="listening-draft-panel"
      className="flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-white/90 px-2.5">
        <button
          type="button"
          onClick={onBackToChat}
          className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>{LISTENING_GAME_UI.backToChat}</span>
        </button>
        <span className="truncate text-sm font-semibold">{LISTENING_GAME_UI.roundThreadTitle}</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="listening-draft-cancel"
            onClick={game.cancelDraft}
            className="inline-flex min-h-9 items-center rounded-md px-2.5 text-xs font-medium text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            {LISTENING_GAME_UI.cancel}
          </button>
          {onClose && (
            <button
              type="button"
              aria-label="Close panel"
              onClick={onClose}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-3">
        {/* 1. Partner selector chips (reachable on 320px & off-page 90-person grids) */}
        <section className="space-y-2" aria-label={LISTENING_GAME_UI.choosePartnerHeading}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {LISTENING_GAME_UI.choosePartnerHeading}
          </p>
          {partners.length === 0 ? (
            <p className="rounded-lg border bg-white p-3 text-xs text-muted-foreground" data-testid="listening-draft-no-partners">
              {LISTENING_GAME_UI.noOptedInPartners}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5" data-testid="listening-draft-partners">
              {partners.map((p) => {
                const selected = p.id === game.draftPartnerId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    data-testid={`listening-partner-chip-${p.id}`}
                    aria-pressed={selected}
                    onClick={() => game.selectDraftPartner(p.id)}
                    className={cn(
                      'inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
                      selected
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-blue-300 bg-blue-50/40 text-blue-950 hover:border-blue-500 hover:bg-blue-50',
                    )}
                  >
                    {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                    <span className="max-w-[11rem] truncate">{p.name}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* 2. Optional Point / Story topic picker */}
        <section className="space-y-2" aria-label={LISTENING_GAME_UI.topicPickerHeading}>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {LISTENING_GAME_UI.topicPickerHeading}
          </p>
          <div className="flex flex-col gap-1.5" data-testid="listening-draft-topics">
            <button
              type="button"
              data-testid="listening-topic-free"
              aria-pressed={!game.draftPointId && !game.draftStoryId}
              onClick={() => game.selectDraftTopic(null, null)}
              className={cn(
                'flex min-h-10 items-center justify-between rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors',
                !game.draftPointId && !game.draftStoryId
                  ? 'border-blue-600 bg-blue-50 text-blue-900'
                  : 'border-blue-200 bg-blue-50/30 text-blue-950 hover:border-blue-400 hover:bg-blue-50',
              )}
            >
              <span>{LISTENING_GAME_UI.freeRoundOption}</span>
              {!game.draftPointId && !game.draftStoryId && <Check className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />}
            </button>
            {!topicsLoading &&
              topics.map((t) => {
                const selected =
                  (t.kind === 'point' && game.draftPointId === t.id) ||
                  (t.kind === 'story' && game.draftStoryId === t.id);
                return (
                  <button
                    key={`${t.kind}:${t.id}`}
                    type="button"
                    data-testid={`listening-topic-${t.kind}-${t.id}`}
                    aria-pressed={selected}
                    onClick={() =>
                      game.selectDraftTopic(t.kind === 'point' ? t.id : null, t.kind === 'story' ? t.id : null)
                    }
                    className={cn(
                      'flex min-h-10 items-start justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors',
                      selected
                        ? 'border-blue-600 bg-blue-50 text-blue-950'
                        : 'border-blue-200 bg-blue-50/30 text-blue-950 hover:border-blue-400 hover:bg-blue-50',
                    )}
                  >
                    <span className="line-clamp-2 min-w-0 flex-1">
                      <span className="mr-1.5 rounded bg-muted px-1 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                        {t.kind}
                      </span>
                      {t.label}
                    </span>
                    {selected && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" aria-hidden="true" />}
                  </button>
                );
              })}
          </div>
        </section>

        {/* 3. Speaker's sealed 0-10 rating (submitting = sends request) */}
        {selectedPartner && (
          <div className="mt-auto pt-2" data-testid="listening-draft-rating">
            <ComprehensionRatingCard
              key={selectedPartner.id}
              question={LISTENING_GAME_UI.speakerQuestion(selectedPartner.name, hasPoint)}
              onSelect={(rating) => void game.submitDraftStart(rating)}
              disabled={game.busyAction === 'start'}
              submitLabel={game.busyAction === 'start' ? 'Sending…' : 'Ask listener'}
              wrapScale
              hideSubmitUntilSelected
              className="border p-3.5 shadow-sm"
              questionClassName="text-sm font-semibold leading-snug text-foreground text-left"
            />
          </div>
        )}
      </div>
    </div>
  );
}
