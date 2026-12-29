/**
 * @file GroupPicker.tsx
 * @description P1800: the "Add people" step shared by New group and a group's Add people. The New message search
 * (people list + exact @handle), a checkbox per person, chosen people as removable chips on top, and a submit button
 * that exists only while someone is chosen. People already in the group show "In group" and cannot be chosen.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useChat } from '../chat-state';
import { dmContacts, filterContacts, pickerRows } from './dm-contacts';
import { Loader2, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { getNeverAddedIds } from '@/app/data/meeting-people-service';
import { FOCUS_RING, HOVER, InlineError, PersonMark } from '../chat-kit';
import { useNewMessageSearch } from '../use-new-message-search';
import { GROUP_COPY, removeChipLabel } from './group-copy';

/** A chosen person; `handle` is set for someone found by exact @handle. */
export type { Chosen } from './dm-contacts';
import type { Chosen } from './dm-contacts';

const BOX = 'h-5 w-5 shrink-0 cursor-pointer rounded accent-blue-700 disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-700 focus-visible:ring-offset-2';

export function GroupPicker({ members, maxChosen, ready, busy, notes, submitLabel, onSubmit, chosen, setChosen }: {
  /** Profile ids already in the group (shown "In group"). */
  members: ReadonlySet<string>;
  /** At most this many people can be chosen. */
  maxChosen: number;
  /** False until the members and free places are known: nobody can be chosen before that. */
  ready: boolean;
  busy: boolean;
  notes: Array<{ key: string; text: string; action?: { label: string; onClick: () => void } }>;
  submitLabel: string;
  onSubmit: () => void;
  chosen: Chosen[];
  setChosen: (next: Chosen[]) => void;
}) {
  useLanguage();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const q = query.trim();
  const { chats } = useChat();
  const { peopleState, handleState, retry, busy: searching } = useNewMessageSearch(q);

  useEffect(() => {
    let live = true;
    getNeverAddedIds().then((ids) => live && setHidden(new Set(ids)), () => {});
    input.current?.focus();
    return () => {
      live = false;
    };
  }, []);

  const contacts = useMemo(() => filterContacts(dmContacts(chats), q), [chats, q]);
  const { rows, subtitle, failed, loading } = pickerRows(contacts, peopleState, handleState, hidden, q);
  const isChosen = (id: string) => chosen.some((c) => c.id === id);
  const full = chosen.length >= maxChosen;
  const toggle = (p: Chosen) => setChosen(isChosen(p.id) ? chosen.filter((c) => c.id !== p.id) : full ? chosen : [...chosen, p]);

  return (
    <>
      {chosen.length > 0 && (
        <ul className="flex max-h-28 shrink-0 flex-wrap gap-2 overflow-y-auto border-b px-4 py-2" aria-label={t`Chosen people`} data-testid="group-chips">
          {chosen.map((c) => (
            <li key={c.id} className="flex min-h-8 max-w-full items-center gap-1 rounded-full bg-blue-50 py-0.5 pl-3 pr-1 text-sm text-blue-700" data-testid="group-chip">
              <span className="min-w-0 break-words [overflow-wrap:anywhere]" title={c.name}>{c.name}</span>
              <button type="button" aria-label={removeChipLabel(c.name)} disabled={busy} onClick={() => setChosen(chosen.filter((x) => x.id !== c.id))} className={cn('flex h-8 w-8 items-center justify-center rounded-full', HOVER, FOCUS_RING)}>
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="shrink-0 px-3 pt-3">
        <label className="flex min-h-11 items-center gap-2 rounded-full bg-muted px-3 text-muted-foreground focus-within:ring-2 focus-within:ring-ring">
          <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
          <input
            ref={input}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={GROUP_COPY.search}
            aria-label={GROUP_COPY.search}
            className="min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground md:text-sm [&::-webkit-search-cancel-button]:hidden"
          />
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-2" data-testid="group-people">
        {failed && <InlineError message={t`Could not load people. Try again.`} onRetry={retry} />}
        {loading && (
          <div role="status" aria-label={t`Loading people`} className="space-y-3 px-4 py-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-3">
                <Skeleton className="h-10 w-10 rounded-full" />
                <Skeleton className="h-4 w-40" />
              </div>
            ))}
          </div>
        )}
        {rows.length > 0 && (
          <ul aria-label={t`People`}>
            {rows.map((p) => {
              const inGroup = members.has(p.id);
              const on = isChosen(p.id);
              return (
                <li key={p.id}>
                  <label className={cn('flex min-h-14 w-full cursor-pointer items-center gap-3 px-4 py-2 text-left has-[:disabled]:cursor-default', !inGroup && HOVER)} data-testid="group-person">
                    <PersonMark person={p} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] text-foreground">{p.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">{inGroup ? GROUP_COPY.inGroup : subtitle(p)}</span>
                    </span>
                    <input type="checkbox" className={BOX} aria-label={p.name} checked={inGroup || on} disabled={inGroup || busy || !ready || (searching && !on) || (full && !on)} onChange={() => toggle(p)} />
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {!loading && !failed && rows.length === 0 && <p className="px-6 py-8 text-center text-sm text-muted-foreground" data-testid="group-empty">{GROUP_COPY.noOne}</p>}
      </div>
      {(chosen.length > 0 || notes.length > 0) && (
        <div className="flex shrink-0 flex-col gap-2 border-t px-4 py-3">
          {notes.map((n) => (
            <div key={n.key} className="flex flex-col gap-2">
              <p role="alert" className="text-sm text-red-700" data-testid="group-note">{n.text}</p>
              {n.action && <Button variant="outline" className="min-h-11 self-start" onClick={n.action.onClick}>{n.action.label}</Button>}
            </div>
          ))}
          {chosen.length > 0 && (
            <Button className="min-h-11 self-end px-6" aria-busy={busy} disabled={busy} onClick={onSubmit}>
              {busy && <Loader2 className="animate-spin" aria-hidden="true" />}
              {submitLabel}
            </Button>
          )}
        </div>
      )}
    </>
  );
}
