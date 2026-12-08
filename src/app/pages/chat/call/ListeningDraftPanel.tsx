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
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { CallTile } from '@/lib/calls/use-call';
import { LISTENING_GAME_UI, questionClass, roundTopicKind } from '@/app/pages/chat/call/call-listening-copy';
import { ListeningPanelHeader } from './ListeningPanelHeader';
import { ListeningTopicPicker } from './ListeningTopicPicker';
import { useRoundTopics } from './round-topics';
import { useCanvasDraftTopics } from './use-canvas-draft-topics';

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
  // P1767: once the only possible listener is picked there is nothing to list.
  const listed = partners.length > 0 && !(partners.length === 1 && selected) && (partners.length > LIST_PARTNERS_ABOVE || someOffPage);
  // The pick shows on their tile, and the question below names them (founder): no "Listener: name" line.
  if (selected && !listed) return null;
  return (
    <section className="space-y-2" aria-label={LISTENING_GAME_UI.listenerLabel}>
      {partners.length === 0 ? (
        <p className="rounded-lg border bg-white p-3 text-xs text-muted-foreground" data-testid="listening-draft-no-partners">
          {LISTENING_GAME_UI.noOptedInPartners}
        </p>
      ) : !selected && (
        <p className="text-sm font-medium text-foreground" data-testid="listening-draft-choose-hint">
          {LISTENING_GAME_UI.chooseListenerHint}
        </p>
      )}
      {listed && (
        <PartnerChips partners={partners} selectedId={game.draftPartnerId} onSelect={game.selectDraftPartner} />
      )}
    </section>
  );
}

const SHORT_PHONE_ROW = '[@media(max-height:700px)]:flex-row [@media(max-height:700px)]:flex-wrap [@media(max-height:700px)]:content-start [@media(max-height:700px)]:items-center [@media(max-height:700px)]:justify-between [@media(max-height:700px)]:gap-1 [@media(max-height:700px)]:py-1.5';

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
  const canvas = useCanvasDraftTopics(conversationId, game);
  const selectedTopic = canvas.selected ?? topics.find((t) => (t.kind === 'point' ? t.id === game.draftPointId : t.id === game.draftStoryId)) ?? null;
  // The search opens in place (founder, P1767); on a phone the number steps aside meanwhile, keeping its value.
  const [pickerOpen, setPickerOpen] = useState(false);
  // The search goes with its listener (left, opted out).
  const hasPartner = selectedPartner !== null;
  useEffect(() => { if (!hasPartner) setPickerOpen(false); }, [hasPartner]);

  return (
    <div data-testid="listening-draft-panel" className="relative flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      <ListeningPanelHeader onClose={game.cancelDraft} closeLabel={LISTENING_GAME_UI.cancel} />
      {/* A phone's drawer can be shorter than the draft: it scrolls rather than run under the call controls. */}
      {/* P1767: on a short phone the listener and the point or story share a line, so both show above the number. */}
      <div className={`flex min-h-0 flex-1 flex-col gap-3 px-3 py-3 ${pickerOpen ? 'overflow-hidden' : `overflow-y-auto ${SHORT_PHONE_ROW}`}`}>
        <div className={pickerOpen ? 'hidden' : 'empty:hidden'}>
          <ListenerSection partners={partners} selected={selectedPartner} game={game} someOffPage={tiles.length > TILES_ON_ONE_PAGE} />
        </div>
        {/* UAT 3: the point or story is offered only once a listener is picked. */}
        {selectedPartner && (
          <ListeningTopicPicker
            topics={topics}
            loading={loading}
            selected={selectedTopic}
            viewerId={userId}
            partnerId={selectedPartner.id}
            onSelect={canvas.pick}
            onOpenChange={setPickerOpen}
            canvas={canvas.picker}
            onPositionSet={canvas.notePositionSet}
          />
        )}
      </div>
      {/* UAT 3: the panel's actions sit at the bottom (score, Submit), never at the top. */}
      {/* P1779 founder UAT: while a picked canvas point still needs your position, the score is not offered at all (a greyed Submit said nothing about why). */}
      {/* P1779 founder UAT: the hint sits where the number will appear, in the panel's empty-state style (as "no one
          opted in"); the score replaces it in place once you hold a position. */}
      {selectedPartner && canvas.needsPosition && (
        <div className={cn('shrink-0 border-t bg-slate-50/80 px-3 py-3 [@media(max-height:700px)]:py-1.5', pickerOpen && 'max-md:hidden [@media(max-height:700px)]:hidden')}>
          <p data-testid="listening-draft-number-waits" className="rounded-lg border bg-white p-3 text-sm font-medium text-foreground">
            {LISTENING_GAME_UI.canvasNumberWaits}
          </p>
        </div>
      )}
      {selectedPartner && !canvas.needsPosition && (
        <div data-testid="listening-draft-rating" className={cn('shrink-0 border-t bg-slate-50/80 px-3 py-3 [@media(max-height:700px)]:py-1.5', pickerOpen && 'max-md:hidden [@media(max-height:700px)]:hidden')}>
          <ComprehensionRatingCard
            key={selectedPartner.id}
            question={LISTENING_GAME_UI.speakerQuestion(selectedPartner.name, roundTopicKind(game.draftPointId, game.draftStoryId))}
            onSelect={(rating) => void game.submitDraftStart(rating)}
            disabled={game.busyAction === 'start'}
            submitLabel={game.busyAction === 'start' ? 'Sending…' : LISTENING_GAME_UI.submitRating}
            emptySubmitHint={LISTENING_GAME_UI.pickNumberFirst}
            scale="slider"
            className="border p-3 shadow-sm sm:p-3.5 [@media(max-height:700px)]:space-y-2 [@media(max-height:700px)]:p-2 max-[340px]:[@media(max-height:700px)]:[&_div.text-muted-foreground]:hidden max-[340px]:[@media(max-height:700px)]:[&_.border-t]:pt-0"
            questionClassName={questionClass(roundTopicKind(game.draftPointId, game.draftStoryId))}
          />
        </div>
      )}
    </div>
  );
}
