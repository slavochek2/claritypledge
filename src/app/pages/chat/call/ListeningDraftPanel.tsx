/**
 * @file ListeningDraftPanel.tsx
 * @description A round about a point or story (P1725, P1857 D5), opened from the chat: who should listen when there is a
 * choice, then the point or story, then Request to listen at the bottom. Both numbers come after the yes. P1857 round 3,
 * D46: in a call's side panel × closes the panel and the choice waits there (RoomSide.tsx keeps it mounted); "Back"
 * cancels the choice and shows the chat. Without a panel to close, × cancels the choice.
 */
import { useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { AskTopic } from '@/app/hooks/use-listening-actions';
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
  /** D46: closes the call's side panel, keeping the choice. */
  onClosePanel?: () => void;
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

/** With one other person there is nobody to choose. */
function ListenerSection({ partners, game }: { partners: { id: string; name: string }[]; game: ListeningGameState }) {
  if (partners.length < 2) return null;
  return (
    <section className="space-y-2" aria-label={LISTENING_GAME_UI.whoShouldListen}>
      <p className="text-sm font-medium text-foreground">{LISTENING_GAME_UI.whoShouldListen}</p>
      <PartnerChips partners={partners} selectedId={game.draftPartnerId} onSelect={game.selectDraftPartner} />
    </section>
  );
}

const SHORT_PHONE_ROW = '[@media(max-height:700px)]:flex-row [@media(max-height:700px)]:flex-wrap [@media(max-height:700px)]:content-start [@media(max-height:700px)]:items-center [@media(max-height:700px)]:justify-between [@media(max-height:700px)]:gap-1 [@media(max-height:700px)]:py-1.5';

export function ListeningDraftPanel({ conversationId, userId, game, tiles, authorNames, onAsk, onClosePanel }: Props) {
  const { topics, loading } = useRoundTopics(conversationId, userId);
  const partners = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tiles) {
      if (t.identity !== userId) map.set(t.identity, authorNames[t.identity] || t.name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [tiles, userId, authorNames]);
  const selectedPartner = partners.find((p) => p.id === game.draftPartnerId) ?? null;
  const canvas = useCanvasDraftTopics(conversationId, game);
  const selectedTopic = canvas.selected ?? topics.find((t) => (t.kind === 'point' ? t.id === game.draftPointId : t.id === game.draftStoryId)) ?? null;
  // The search opens in place (founder, P1767); on a phone the button steps aside meanwhile.
  const [pickerOpen, setPickerOpen] = useState(false);
  // The search goes with its listener (left the call).
  const hasPartner = selectedPartner !== null;
  useEffect(() => { if (!hasPartner) setPickerOpen(false); }, [hasPartner]);
  // Everyone but one person left while this was open: that person is the choice.
  const soleId = partners.length === 1 ? partners[0]?.id ?? null : null;
  const { selectDraftPartner } = game;
  useEffect(() => { if (soleId && !hasPartner) selectDraftPartner(soleId); }, [soleId, hasPartner, selectDraftPartner]);

  return (
    <div data-testid="listening-draft-panel" className="relative flex min-h-0 flex-1 flex-col bg-slate-50/80 text-foreground">
      <ListeningPanelHeader
        onClose={onClosePanel ?? game.cancelDraft}
        onChat={onClosePanel ? game.cancelDraft : undefined}
        closeLabel={onClosePanel ? CALL_SCREEN_COPY.closeChat : LISTENING_GAME_UI.cancel}
      />
      {/* A phone's drawer can be shorter than the draft: it scrolls rather than run under the call controls. */}
      {/* P1767: on a short phone the listener and the point or story share a line, so both show above the number. */}
      <div className={`flex min-h-0 flex-1 flex-col gap-3 px-3 py-3 ${pickerOpen ? 'overflow-hidden' : `overflow-y-auto ${SHORT_PHONE_ROW}`}`}>
        <div className={pickerOpen ? 'hidden' : 'empty:hidden'}>
          <ListenerSection partners={partners} game={game} />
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
      {/* P1779 founder UAT: while a picked canvas point still needs your position, the hint stands where the button will be. */}
      {selectedPartner && (
        <div data-testid="listening-draft-actions" className={cn('shrink-0 border-t bg-slate-50/80 px-3 py-3 [@media(max-height:700px)]:py-1.5', pickerOpen && 'max-md:hidden [@media(max-height:700px)]:hidden')}>
          {canvas.needsPosition ? (
            <p data-testid="listening-draft-number-waits" className="rounded-lg border bg-white p-3 text-sm font-medium text-foreground">
              {LISTENING_GAME_UI.canvasNumberWaits}
            </p>
          ) : (
            <Button
              type="button"
              data-testid="listening-draft-ask"
              className="h-11 w-full text-base"
              disabled={game.busyAction === 'start'}
              onClick={() => onAsk(selectedPartner.id, { pointId: game.draftPointId, storyId: game.draftStoryId, canvasId: game.draftCanvasId })}
            >
              {LISTENING_GAME_UI.pullUpToSpeak}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
