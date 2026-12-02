/**
 * @file ListeningDraftPanel.tsx
 * @description P1725 (UAT round 2): the Speaker's local draft, in the order of the round:
 * 1) tap the listener's tile (the panel opens only once one is chosen, UAT 3; a list appears only
 *    when tiles may be off screen), 2) an optional point or story through a picker button, shown
 *    once a listener is picked, 3) the sealed 0-10 slider and Submit at the bottom (always enabled:
 *    pressing it with no number asks for one). X cancels the draft, the same as pulling the strap down.
 */
import { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ComprehensionRatingCard } from '@/app/components/shared/comprehension-rating-card';
import { listEligibleRoundTopics, type EligibleRoundTopic } from '@/app/data/call-listening-game';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { ListeningPanelHeader } from './ListeningPanelHeader';
import { ListeningTopicPicker } from './ListeningTopicPicker';

/** Above this many candidates some may sit on another grid page (mobile shows 4 tiles a page). */
const LIST_PARTNERS_ABOVE = 3;
/** A phone's stage page holds 4 tiles (CallStage MOBILE_PAGE_SIZE): with more people, a partner may be on another page, so list them. */
const TILES_ON_ONE_PAGE = 4;

interface Props {
  conversationId: string;
  userId: string;
  game: ListeningGameState;
  tiles: readonly CallTile[];
  authorNames: Record<string, string>;
}

function useRoundTopics(conversationId: string, userId: string) {
  const [topics, setTopics] = useState<EligibleRoundTopic[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    void listEligibleRoundTopics(conversationId, userId)
      .then((list) => { if (alive) setTopics(list); })
      .catch(() => { if (alive) setTopics([]); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [conversationId, userId]);
  return { topics, loading };
}

function PartnerChips({ partners, selectedId, onSelect }: {
  partners: { id: string; name: string }[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" data-testid="listening-draft-partners">
      {partners.map((p) => {
        const selected = p.id === selectedId;
        return (
          <button
            key={p.id}
            type="button"
            data-testid={`listening-partner-chip-${p.id}`}
            aria-pressed={selected}
            onClick={() => onSelect(p.id)}
            className={cn(
              'inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
              selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-blue-300 text-blue-950 hover:border-blue-500 hover:bg-blue-50',
            )}
          >
            {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
            <span className="max-w-[11rem] truncate">{p.name}</span>
          </button>
        );
      })}
    </div>
  );
}

function ListenerSection({ partners, selected, game, someOffPage }: {
  partners: { id: string; name: string }[];
  /** More people than one stage page shows: some partner tiles may be out of sight. */
  someOffPage: boolean;
  selected: { id: string; name: string } | null;
  game: ListeningGameState;
}) {
  return (
    <section className="space-y-2" aria-label={LISTENING_GAME_UI.listenerLabel}>
      {partners.length === 0 ? (
        <p className="rounded-lg border bg-white p-3 text-xs text-muted-foreground" data-testid="listening-draft-no-partners">
          {LISTENING_GAME_UI.noOptedInPartners}
        </p>
      ) : selected ? (
        <p className="text-sm" data-testid="listening-draft-listener">
          <span className="text-muted-foreground">{LISTENING_GAME_UI.listenerLabel}: </span>
          <span className="font-semibold">{selected.name}</span>
        </p>
      ) : (
        <p className="text-sm font-medium text-foreground" data-testid="listening-draft-choose-hint">
          {LISTENING_GAME_UI.chooseListenerHint}
        </p>
      )}
      {partners.length > 0 && (partners.length > LIST_PARTNERS_ABOVE || someOffPage) && (
        <PartnerChips partners={partners} selectedId={game.draftPartnerId} onSelect={game.selectDraftPartner} />
      )}
    </section>
  );
}

export function ListeningDraftPanel({ conversationId, userId, game, tiles, authorNames }: Props) {
  const { topics, loading } = useRoundTopics(conversationId, userId);
  const partners = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tiles) {
      if (t.identity !== userId && game.optedInIds.has(t.identity)) map.set(t.identity, authorNames[t.identity] || t.name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [tiles, userId, game.optedInIds, authorNames]);
  const selectedPartner = partners.find((p) => p.id === game.draftPartnerId) ?? null;
  const selectedTopic = topics.find((t) => (t.kind === 'point' ? t.id === game.draftPointId : t.id === game.draftStoryId)) ?? null;
  // While the topic sheet covers the draft, what it covers is inert: no focus, no clicks, skipped by Tab.
  const [pickerOpen, setPickerOpen] = useState(false);

  return (
    <div data-testid="listening-draft-panel" className="relative flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      <div inert={pickerOpen}>
        <ListeningPanelHeader onClose={game.cancelDraft} closeLabel={LISTENING_GAME_UI.cancel} />
      </div>
      {/* A phone's drawer can be shorter than the draft: it scrolls rather than run under the call controls. */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
        <div inert={pickerOpen}>
          <ListenerSection partners={partners} selected={selectedPartner} game={game} someOffPage={tiles.length > TILES_ON_ONE_PAGE} />
        </div>
        {/* UAT 3: the point or story is offered only once a listener is picked. */}
        {selectedPartner && (
          <ListeningTopicPicker
            topics={topics}
            loading={loading}
            selected={selectedTopic}
            onSelect={(t) => game.selectDraftTopic(t?.kind === 'point' ? t.id : null, t?.kind === 'story' ? t.id : null)}
            onOpenChange={setPickerOpen}
          />
        )}
      </div>
      {/* UAT 3: the panel's actions sit at the bottom (score, Submit), never at the top. */}
      {selectedPartner && (
        <div data-testid="listening-draft-rating" inert={pickerOpen} className="shrink-0 border-t bg-slate-50/80 px-3 py-3">
          <ComprehensionRatingCard
            key={selectedPartner.id}
            question={LISTENING_GAME_UI.speakerQuestion(selectedPartner.name, Boolean(game.draftPointId))}
            onSelect={(rating) => void game.submitDraftStart(rating)}
            disabled={game.busyAction === 'start'}
            submitLabel={game.busyAction === 'start' ? 'Sending…' : LISTENING_GAME_UI.submitRating}
            emptySubmitHint={LISTENING_GAME_UI.pickNumberFirst}
            scale="slider"
            className="border p-3 shadow-sm sm:p-3.5"
            questionClassName="text-sm font-semibold leading-snug text-foreground text-left"
          />
        </div>
      )}
    </div>
  );
}
