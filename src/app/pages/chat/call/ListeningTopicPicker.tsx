/**
 * @file ListeningTopicPicker.tsx
 * @description P1725 (UAT round 2): the optional point-or-story choice for a listening round.
 * A single button in the draft panel; pressing it opens a search and its list in the same place (as /live's
 * picker does, founder P1767): the panel stays, and only the list scrolls. Once a topic is
 * chosen, a public point shows as its full card (P1772), a story or a private point as one line, with Change and
 * Remove side by side under it. Change, then closing the list, keeps the choice; Remove brings back the list button, focused.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';
import { ListeningRoundPointCard } from './ListeningRoundPointCard';

function KindBadge({ kind }: { kind: EligibleRoundTopic['kind'] }) {
  return (
    <span className="mr-1.5 shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
      {kind}
    </span>
  );
}

/**
 * Escape, from inside the search, closes it and goes no further (so the call panel stays open).
 */
function useSheetEscape(sheet: RefObject<HTMLDivElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close.current();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [sheet]);
}

function PickerSheet({
  topics,
  loading,
  onPick,
  onClose,
}: {
  topics: readonly EligibleRoundTopic[];
  loading: boolean;
  onPick: (topic: EligibleRoundTopic) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const sheet = useRef<HTMLDivElement>(null);
  useSheetEscape(sheet, onClose);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? topics.filter((t) => t.label.toLowerCase().includes(q)) : topics;
  }, [topics, query]);
  return (
    <div
      data-testid="listening-topic-sheet"
      role="group"
      aria-label={LISTENING_GAME_UI.searchTopics}
      ref={sheet}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border bg-white"
    >
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b px-1">
        <label className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-lg px-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">{LISTENING_GAME_UI.searchTopics}</span>
          <input
            data-testid="listening-topic-search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={LISTENING_GAME_UI.searchTopics}
            className="min-w-0 flex-1 bg-transparent text-base outline-none md:text-sm"
          />
        </label>
        <button
          type="button"
          aria-label={LISTENING_GAME_UI.closeSearch}
          onClick={onClose}
          className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto p-2">
        {loading && filtered.length === 0 && (
          <li className="p-3 text-sm text-muted-foreground" data-testid="listening-topic-loading">{LISTENING_GAME_UI.loadingTopics}</li>
        )}
        {!loading && filtered.length === 0 && (
          <li className="p-3 text-sm text-muted-foreground">{LISTENING_GAME_UI.noTopicsFound}</li>
        )}
        {filtered.map((t) => (
          <li key={`${t.kind}:${t.id}`}>
            <button
              type="button"
              data-testid={`listening-topic-${t.kind}-${t.id}`}
              onClick={() => onPick(t)}
              className="flex min-h-11 w-full items-start rounded-lg px-2.5 py-2 text-left text-sm hover:bg-blue-50"
            >
              <KindBadge kind={t.kind} />
              <span className="line-clamp-2 min-w-0 flex-1">{t.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** P1772: a picked point's card scrolls inside its own area, so the buttons under it, the number and Submit stay on screen. */
const CARD_AREA = 'min-h-0 max-h-[min(20rem,34dvh)] overflow-y-auto [@media(max-height:700px)]:max-h-[24dvh]';

export function ListeningTopicPicker({
  topics,
  loading,
  selected,
  viewerId,
  partnerId,
  onSelect,
  onOpenChange,
}: {
  topics: readonly EligibleRoundTopic[];
  loading: boolean;
  selected: EligibleRoundTopic | null;
  viewerId: string;
  /** The picked listener, whose position the point card shows, as in the round. */
  partnerId: string | null;
  onSelect: (topic: EligibleRoundTopic | null) => void;
  /** The panel gives the open search its room. */
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpenState] = useState(false);
  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };
  // When the search closes, focus goes back to the button that opened it (Add, or Change).
  const trigger = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  // After Remove, the same ref is the list button that comes back.
  useEffect(() => {
    if (!open && refocus.current) {
      refocus.current = false;
      trigger.current?.focus();
    }
  }, [open, selected]);
  const close = () => {
    refocus.current = true;
    setOpen(false);
  };
  if (open) {
    return (
      <PickerSheet
        topics={topics}
        loading={loading}
        onClose={close}
        onPick={(t) => {
          onSelect(t);
          close();
        }}
      />
    );
  }
  if (selected) {
    // Founder UAT (2026-12-04): every picked point, public or private, is its full card; only a story stays one line.
    const fullCard = selected.kind === 'point';
    return (
      <div data-testid="listening-topic-selected" className="flex w-full min-w-0 shrink-0 flex-col gap-2">
        {fullCard
          ? <div className={CARD_AREA}><ListeningRoundPointCard pointId={selected.id} viewerId={viewerId} ownerId={partnerId} fallbackText={selected.label} /></div>
          : (
            <div data-testid="listening-topic-line" className="flex items-start rounded-lg border bg-white px-3 py-2 text-sm shadow-sm">
              <KindBadge kind={selected.kind} />
              <span className="line-clamp-2 min-w-0">{selected.label}</span>
            </div>
          )}
        {/* Below the card, side by side, as the buttons under a point draft (founder, P1772). */}
        <div className="flex shrink-0 items-center justify-end gap-2">
          <Button ref={trigger} type="button" variant="outline" data-testid="listening-topic-change" onClick={() => setOpen(true)} className="min-h-10">
            {LISTENING_GAME_UI.changeTopic}
          </Button>
          <Button
            type="button"
            variant="outline"
            data-testid="listening-topic-remove"
            onClick={() => {
              refocus.current = true;
              onSelect(null);
            }}
            className="min-h-10"
          >
            {LISTENING_GAME_UI.removeTopic}
          </Button>
        </div>
      </div>
    );
  }
  return (
    // Optional, so secondary: blue-bordered and a little down from the header (founder, P1767).
    <Button ref={trigger} type="button" variant="outline" data-testid="listening-topic-open" onClick={() => setOpen(true)} className="mx-auto mt-10 min-h-10 w-fit shrink-0 [@media(max-height:700px)]:mt-0">
      <Plus className="h-4 w-4" aria-hidden="true" />
      {LISTENING_GAME_UI.addTopic}
    </Button>
  );
}
