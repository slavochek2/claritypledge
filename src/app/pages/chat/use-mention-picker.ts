/**
 * @file use-mention-picker.ts
 * @description P1520 / P1521: the @ list's state for the composer: what is typed after the @, what matches, the keys, and what a pick does.
 */
import { t } from '@lingui/core/macro';
import { useEffect, useState, type KeyboardEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';
import { COMPOSER_MAX, joinTagged } from './composer-tags';
import { matchMentions, mentionQuery, type MentionEntry } from './mention-picker';
import { insertMention } from './mention-text';
import type { useComposerTags } from './use-composer-tags';

interface Options {
  field: RefObject<HTMLTextAreaElement | null>;
  draftKey: string;
  text: string;
  caret: number;
  mentions: MentionEntry[] | undefined;
  /** The chat's people are still being read. */
  loading: boolean;
  /** Private mode has no @ list. */
  off: boolean;
  tags: ReturnType<typeof useComposerTags>;
  trackCaret: (at: number) => void;
  onStart?: () => void;
  /** An entry that is not a person switches the composer's mode. */
  onMode?: (entry: MentionEntry) => void;
  /** The field's own limit (a story answer is longer than a chat message). */
  max?: number;
}

export type MentionPickerState = ReturnType<typeof useMentionPicker>;

export function useMentionPicker({ field, draftKey, text, caret, mentions, loading: reading, off, tags, trackCaret, onStart, onMode, max = COMPOSER_MAX }: Options) {
  const [chosen, setActive] = useState(0);
  const [closed, setClosed] = useState(false);
  // Not with the caret in or right after a name already picked: Enter there sends, it does not pick again.
  const onTag = tags.spans.some((s) => caret > s.start && caret <= s.end);
  const typed = mentions && !off && !onTag ? mentionQuery(text, caret) : null;
  // Nor from an @ inside a name already picked, typed on past ("@Bob Lee" after picking Bob, or the inner @ of "Team @Bob"):
  // that @ belongs to the tag, and a pick would swap the person.
  const from = typed === null ? -1 : caret - typed.length - 1;
  const query = typed !== null && tags.spans.some((s) => from >= s.start && from < s.end) ? null : typed;
  const typing = query !== null;
  useEffect(() => {
    if (typing) onStart?.();
  }, [typing, onStart]);
  const options = query === null ? [] : matchMentions(mentions ?? [], query);
  const open = options.length > 0 && !closed;
  const active = chosen < options.length ? chosen : 0; // the list can get shorter under the arrow keys when it is read again
  const loading = typing && reading && options.length === 0 && !closed;
  useEffect(() => {
    setActive(0);
    setClosed(false);
  }, [query]);
  const listId = `${draftKey}-mentions`;

  const pickPerson = (person: { id: string; name: string }, from: number, at: number) => {
    const next = insertMention(tags.stored, from, at, person);
    if (joinTagged(tags.tags, next.value).length > max) {
      toast.error(t`That message is too long to tag another person.`);
      return;
    }
    // At once, not on the next frame: a letter typed in between would land before the caret moved ("ee heres").
    flushSync(() => tags.setStored(next.value));
    trackCaret(next.caret);
    field.current?.focus();
    field.current?.setSelectionRange(next.caret, next.caret);
  };

  const pick = (entry: MentionEntry) => {
    const at = field.current?.selectionStart ?? text.length;
    const from = at - (mentionQuery(text, at)?.length ?? 0) - 1;
    if (entry.person) {
      pickPerson(entry.person, from, at);
      return;
    }
    tags.setWords((text.slice(0, from) + text.slice(at)).replace(/^\s+$/, ''));
    onMode?.(entry);
    requestAnimationFrame(() => field.current?.focus());
  };

  /** What a key does while the list is open; undefined: the key is the field's. */
  const openKey = (e: KeyboardEvent): (() => void) | undefined => {
    const o = options[active];
    switch (e.key) {
      case 'ArrowDown':
        return () => setActive((active + 1) % options.length);
      case 'ArrowUp':
        return () => setActive((active + options.length - 1) % options.length);
      case 'Escape':
        return () => setClosed(true);
      case 'Enter': // Shift+Enter is a new line
      case 'Tab':
        return e.nativeEvent.isComposing || (e.key === 'Enter' && e.shiftKey) ? undefined : () => o && pick(o);
      default:
        return undefined;
    }
  };
  /** While the people are being read, Enter waits for them instead of sending a half-typed name. */
  const loadingKey = (e: KeyboardEvent): (() => void) | undefined => {
    if (e.nativeEvent.isComposing) return undefined;
    if (e.key === 'Escape') return () => setClosed(true);
    return e.key === 'Enter' && !e.shiftKey ? () => undefined : undefined;
  };
  /** True when the key was the list's. */
  const onKeyDown = (e: KeyboardEvent): boolean => {
    const act = open ? openKey(e) : loading ? loadingKey(e) : undefined;
    if (!act) return false;
    e.preventDefault();
    act();
    return true;
  };

  const current = open ? options[active] : undefined;
  const aria = {
    'aria-autocomplete': mentions ? ('list' as const) : undefined,
    'aria-controls': open ? listId : undefined,
    'aria-activedescendant': current ? `${listId}-${current.id}` : undefined,
  };
  return { listId, options, active, open, loading, pick, onKeyDown, aria };
}
