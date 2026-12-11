/**
 * @file use-record-panel.ts
 * @description P1799 (founder 2026-12-10): the Record panel's open state. On desktop it is a side panel in the chat panel's
 * place, so opening it closes the chat and the people list, and opening either of those closes it (one side panel at a
 * time). Below 1024 px it is a dialog over the call, and the chat drawer stays as it was. Closing it gives focus back to ⋮.
 */
import { useCallback, useState, type RefObject } from 'react';
import type { PeopleWiring } from './use-call-screen-actions';

export interface RecordPanelWiring {
  open: boolean;
  show: () => void;
  /** Closed by its own close button or Escape: focus goes back to ⋮. */
  close: () => void;
  /** Closed because another side panel opens: focus stays where the person pressed. */
  hide: () => void;
}

export function useRecordPanel(isDesktop: boolean, people: PeopleWiring, setChatOpen: (open: boolean) => void, root: RefObject<HTMLDivElement | null>): RecordPanelWiring {
  const [open, setOpen] = useState(false);
  const { close: closePeople } = people;
  const show = useCallback(() => {
    if (isDesktop) {
      closePeople();
      setChatOpen(false);
    }
    setOpen(true);
  }, [isDesktop, closePeople, setChatOpen]);
  const close = useCallback(() => {
    setOpen(false);
    root.current?.querySelector<HTMLElement>('[data-testid="call-more"]')?.focus();
  }, [root]);
  const hide = useCallback(() => setOpen(false), []);
  return { open, show, close, hide };
}

/** The people list's toggle and the Chat control close the Record panel first (one side panel at a time). */
export function closingRecord<A extends unknown[]>(record: RecordPanelWiring, fn: (...a: A) => void): (...a: A) => void {
  return (...a: A) => {
    if (record.open) record.hide();
    fn(...a);
  };
}

/** The Screen's side panels: the people list (its toggle closes the Record panel) and the Record panel. */
export function useSidePanels(isDesktop: boolean, rawPeople: PeopleWiring, setChatOpen: (open: boolean) => void, root: RefObject<HTMLDivElement | null>) {
  const record = useRecordPanel(isDesktop, rawPeople, setChatOpen, root);
  const people: PeopleWiring = { ...rawPeople, toggle: closingRecord(record, rawPeople.toggle) };
  return { record, people };
}
