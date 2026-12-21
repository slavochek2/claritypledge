/**
 * @file ListeningDraftPanel.tsx
 * @description P1857 D55, D82: the "Request to listen" view, opened by the ask at every size and from the chat: who should
 * listen when there is a choice, then what about (optional, D63), then Send at the bottom, the panel's one filled button. Both numbers come after the yes. Round 7, D94: × closes it and forgets the
 * choice (it replaced D46's "× keeps it"); the chat or Your Mirror only hides it (D65). The header has × only, no Back.
 */
import { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ASK_YIELDS_LIGHT } from '@/app/components/calls/room/room-style';
import { Button } from '@/components/ui/button';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { AskTopic } from '@/app/hooks/use-listening-actions';
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import type { CallTile } from '@/lib/calls/use-call';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { ListeningPanelHeader } from './ListeningPanelHeader';
import { CALL_SCREEN_COPY } from './call-screen-copy';
import { ListeningTopicPicker } from './ListeningTopicPicker';
import { useRoundTopics } from './round-topics';
import { useCanvasDraftTopics } from './use-canvas-draft-topics';

interface Props {
  conversationId: string;
  userId: string;
  game: ListeningGameState;
  tiles: readonly CallTile[];
  authorNames: Record<string, string>;
  onAsk: (partnerId: string, topic: AskTopic) => void;
  /** Closes the call's side panel; × forgets the choice as well (D94). */
  onClosePanel?: () => void;
  /** False while the chat or Your Mirror hides it: coming back reads the list again (something may have been shared). */
  shown?: boolean;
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
              selected ? 'border-blue-600 bg-blue-100 text-blue-900' : 'border-blue-300 text-blue-950 hover:border-blue-500 hover:bg-blue-50',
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

/** With one other person there is nobody to choose, unless the one picked before has left (D82): then the name is asked. */
function ListenerSection({ partners, game }: { partners: { id: string; name: string }[]; game: ListeningGameState }) {
  const picked = partners.find((p) => p.id === game.draftPartnerId);
  if (partners.length === 0 || (partners.length === 1 && (picked || !game.draftPartnerId))) return null;
  return (
    <section className="space-y-2" aria-label={LISTENING_GAME_UI.whoShouldListen}>
      <p className="text-sm font-medium text-foreground">{LISTENING_GAME_UI.whoShouldListen}</p>
      <PartnerChips partners={partners} selectedId={game.draftPartnerId} onSelect={game.selectDraftPartner} />
      {picked && game.rosterLoaded && !game.optedInIds.has(picked.id) && <p data-testid="listening-partner-sees-principle" className="text-xs text-muted-foreground">{LISTENING_GAME_UI.seesPrincipleOnAccept}</p>}
    </section>
  );
}

const keptLabel = (kind: 'point' | 'story') => (kind === 'story' ? LISTENING_GAME_UI.aboutStory : LISTENING_GAME_UI.aboutPoint);

/** The picked point or story while the lists that know its words do not hold it: its card reads it by itself. */
function namedTopic(game: ListeningGameState): EligibleRoundTopic | null {
  if (game.draftCanvasId) return null;
  if (game.draftPointId) return { kind: 'point', id: game.draftPointId, label: keptLabel('point') };
  return game.draftStoryId ? { kind: 'story', id: game.draftStoryId, label: keptLabel('story') } : null;
}

export function ListeningDraftPanel({ conversationId, userId, game, tiles, authorNames, onAsk, onClosePanel, shown = true }: Props) {
  const { topics, loading, failed, retry } = useRoundTopics(conversationId, userId, shown);
  const partners = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tiles) {
      if (t.identity !== userId) map.set(t.identity, authorNames[t.identity] || t.name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [tiles, userId, authorNames]);
  const selectedPartner = partners.find((p) => p.id === game.draftPartnerId) ?? null;
  const canvas = useCanvasDraftTopics(conversationId, game);
  const selectedTopic = canvas.selected ?? topics.find((t) => (t.kind === 'point' ? t.id === game.draftPointId : t.id === game.draftStoryId)) ?? namedTopic(game);
  // While the search has the keyboard, Send steps aside on a phone, so some of the list shows above the keyboard.
  const [searching, setSearching] = useState(false);
  // Nobody was picked and everyone but one person left while this was open: that person is the choice. Someone who was
  // picked is never replaced by whoever stays.
  const soleId = partners.length === 1 ? partners[0]?.id ?? null : null;
  const { selectDraftPartner, draftPartnerId } = game;
  useEffect(() => { if (soleId && !draftPartnerId) selectDraftPartner(soleId); }, [soleId, draftPartnerId, selectDraftPartner]);

  return (
    <div data-testid="listening-draft-panel" className="relative flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      <ListeningPanelHeader
        title={LISTENING_GAME_UI.pullUpToSpeak}
        // Round 7, D94: × closes it and forgets the choice, with no question; the next Request to listen starts empty.
        onClose={() => { game.cancelDraft(); onClosePanel?.(); }}
        closeLabel={onClosePanel ? CALL_SCREEN_COPY.closeChat : LISTENING_GAME_UI.cancel}
      />
      {/* A phone's drawer can be shorter than the draft: it scrolls rather than run under the call controls. */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3">
        <ListenerSection partners={partners} game={game} />
        {/* UAT 3: the list is offered only once a listener is picked. One named by the press (Start on a point or story in a
            group, D82) shows from the start. */}
        {(selectedPartner || selectedTopic) && (
          <ListeningTopicPicker
            topics={topics}
            loading={loading}
            failed={failed}
            onRetry={retry}
            selected={selectedTopic}
            viewerId={userId}
            partnerId={selectedPartner?.id ?? null}
            onSelect={canvas.pick}
            onSearching={setSearching}
            canvas={canvas.picker}
            onPositionSet={canvas.notePositionSet}
          />
        )}
      </div>
      {/* P1779 founder UAT: while a picked canvas point still needs your position, the hint stands where the button will be. */}
      {selectedPartner && (
        <div data-testid="listening-draft-actions" className={cn('shrink-0 border-t bg-slate-50/80 px-3 py-3 [@media(max-height:700px)]:py-1.5', searching && 'max-lg:hidden')}>
          {canvas.needsPosition ? (
            <p data-testid="listening-draft-number-waits" className="rounded-lg border bg-white p-3 text-sm font-medium text-foreground">
              {LISTENING_GAME_UI.canvasNumberWaits}
            </p>
          ) : (
            <Button
              type="button"
              data-testid="listening-draft-ask"
              // D19: like the call's other asks, it gives up its fill while a question stands over the call (the host's
              // meeting card on a desktop, a dialog); round 7's walk found the two filled side by side.
              className={cn('h-11 w-full text-base', ASK_YIELDS_LIGHT)}
              disabled={game.busyAction === 'start'}
              onClick={() => onAsk(selectedPartner.id, { pointId: game.draftPointId, storyId: game.draftStoryId, canvasId: game.draftCanvasId })}
            >
              {LISTENING_GAME_UI.sendRequest}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
