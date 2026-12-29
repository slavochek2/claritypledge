/**
 * @file EditBox.tsx
 * @description P1512: the in-place editor under a message you wrote. Enter saves on a desktop pointer, Escape
 * cancels; a touch keyboard keeps Enter for the new line.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { Button } from '@/components/ui/button';
import { hasFinePointer } from './chat-hooks';
import { PRIMARY_CLASS } from './chat-kit';
import { useRef } from 'react';
import { decodeMentions, editMentions } from './mention-text';

export interface EditBoxProps {
  /** The stored value: the tags it keeps are tokens (P1521); the field shows their names. */
  draft: string;
  saving: boolean;
  error: string | null;
  onChange: (value: string) => void;
  onSave: () => void;
  onCancel: () => void;
}

/**
 * An Undo or Redo: the nearest state back (or forward) whose words are the box's words now (the browser may undo several typed
 * characters at once); it moves the history there. Anything else, or no such state: undefined.
 */
function stepHistory(h: { states: string[]; at: number }, kind: string, words: string): string | undefined {
  const step = kind === 'historyUndo' ? -1 : kind === 'historyRedo' ? 1 : 0;
  if (step === 0) return undefined;
  for (let i = h.at + step; i >= 0 && i < h.states.length; i += step) {
    const state = h.states[i];
    if (state !== undefined && decodeMentions(state).text === words) {
      h.at = i;
      return state;
    }
  }
  return undefined;
}

export function EditBox({ draft, saving, error, onChange, onSave, onCancel }: EditBoxProps) {
  useLanguage();
  const selection = useRef<{ start: number; end: number } | undefined>(undefined);
  const keep = (el: HTMLTextAreaElement) => { selection.current = { start: el.selectionStart, end: el.selectionEnd }; };
  // Undo and Redo step through the states this box has held, tags included (the browser keeps only the words)
  const history = useRef<{ states: string[]; at: number }>({ states: [draft], at: 0 });
  const handled = useRef<Event | null>(null);
  const typed = (el: HTMLTextAreaElement, native: Event) => {
    if (handled.current === native) return;
    handled.current = native;
    const kind = (native as InputEvent).inputType ?? '';
    // text dropped in replaces nothing that was selected (a drag reports no selection first)
    const next = stepHistory(history.current, kind, el.value)
      ?? editMentions(draft, el.value, el.selectionStart ?? undefined, kind === 'insertFromDrop' ? undefined : selection.current);
    if (history.current.states[history.current.at] !== next) {
      history.current.states = [...history.current.states.slice(0, history.current.at + 1), next];
      history.current.at += 1;
    }
    onChange(next);
  };
  return (
    <div className="mt-1" data-testid="edit-message">
      <textarea
        value={decodeMentions(draft).text}
        // every way the selection can be known before an input (Safari fires no select for a caret moved by a key)
        onSelect={(e) => keep(e.currentTarget)}
        onKeyUp={(e) => keep(e.currentTarget)}
        onMouseUp={(e) => keep(e.currentTarget)}
        onBeforeInput={(e) => keep(e.currentTarget)}
        onPaste={(e) => keep(e.currentTarget)}
        onCut={(e) => keep(e.currentTarget)}
        // both: an input event alone carries the same words pasted over a selected tag (React sends no change for it);
        // a change event alone is what some tools send. One browser event is handled once.
        onChange={(e) => typed(e.currentTarget, e.nativeEvent)}
        onInput={(e) => typed(e.currentTarget, e.nativeEvent)}
        aria-label={t`Edit message`}
        rows={2}
        autoFocus
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && hasFinePointer()) {
            e.preventDefault();
            onSave();
          }
        }}
        className="block w-full resize-none rounded-lg border bg-background px-3 py-2 text-base outline-none focus:border-gray-500 md:text-[15px]"
      />
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
      <div className="mt-1 flex gap-2">
        <Button variant="outline" className="min-h-10" onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
        <Button className={PRIMARY_CLASS} disabled={saving} onClick={onSave}>
          <Trans>Save</Trans>
        </Button>
      </div>
    </div>
  );
}
