/**
 * @file ListeningTopicPicker.tsx
 * @description P1725 (UAT round 2): the optional point-or-story choice for a listening round.
 * A single button in the draft panel; pressing it opens a search sheet over the panel (as /live's
 * picker does), so the panel itself never lists every story and never scrolls. Once a topic is
 * chosen the button becomes a compact row with Change and Remove.
 */
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, Plus, Search } from 'lucide-react';
import type { EligibleRoundTopic } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from './call-listening-copy';

function KindBadge({ kind }: { kind: EligibleRoundTopic['kind'] }) {
  return (
    <span className="mr-1.5 shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
      {kind}
    </span>
  );
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The sheet covers the draft: Escape closes it (and goes no further, so the call panel stays open), Tab stays inside it. */
function useSheetKeys(sheet: RefObject<HTMLDivElement | null>, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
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
  useSheetKeys(sheet, onClose);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? topics.filter((t) => t.label.toLowerCase().includes(q)) : topics;
  }, [topics, query]);
  return (
    <div
      data-testid="listening-topic-sheet"
      role="dialog"
      aria-modal="true"
      aria-label={LISTENING_GAME_UI.searchTopics}
      ref={sheet}
      className="absolute inset-0 z-20 flex flex-col bg-white"
    >
      <div className="flex h-12 shrink-0 items-center gap-1.5 border-b px-2">
        <button
          type="button"
          aria-label={LISTENING_GAME_UI.roundThreadTitle}
          onClick={onClose}
          className="inline-flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground hover:bg-muted"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <label className="flex min-h-10 flex-1 items-center gap-2 rounded-full border px-3 focus-within:ring-2 focus-within:ring-ring">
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

export function ListeningTopicPicker({
  topics,
  loading,
  selected,
  onSelect,
}: {
  topics: readonly EligibleRoundTopic[];
  loading: boolean;
  selected: EligibleRoundTopic | null;
  onSelect: (topic: EligibleRoundTopic | null) => void;
}) {
  const [open, setOpen] = useState(false);
  // When the sheet closes, focus goes back to the button that opened it (Add, or Change).
  const trigger = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (!open && refocus.current) {
      refocus.current = false;
      trigger.current?.focus();
    }
  }, [open]);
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
    return (
      <div data-testid="listening-topic-selected" className="flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm">
        <span className="flex min-w-0 flex-1 items-start">
          <KindBadge kind={selected.kind} />
          <span className="line-clamp-2 min-w-0">{selected.label}</span>
        </span>
        <button ref={trigger} type="button" onClick={() => setOpen(true)} className="min-h-9 shrink-0 rounded-md px-2 text-xs font-medium text-blue-700 hover:bg-blue-50">
          {LISTENING_GAME_UI.changeTopic}
        </button>
        <button type="button" data-testid="listening-topic-remove" onClick={() => onSelect(null)} className="min-h-9 shrink-0 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted">
          {LISTENING_GAME_UI.removeTopic}
        </button>
      </div>
    );
  }
  return (
    <button
      ref={trigger}
      type="button"
      data-testid="listening-topic-open"
      onClick={() => setOpen(true)}
      className="inline-flex min-h-10 w-fit items-center gap-1.5 rounded-full border border-blue-300 px-3 text-xs font-medium text-blue-700 hover:border-blue-500 hover:bg-blue-50"
    >
      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
      {LISTENING_GAME_UI.addTopic}
    </button>
  );
}
