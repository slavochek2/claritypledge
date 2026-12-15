/**
 * @file use-record-panel.ts
 * @description P1799 (founder 2026-12-10): the Record panel's open state. On desktop it is a side panel in the chat panel's
 * place, so opening it closes the chat and the people list, and opening either of those closes it (one side panel at a
 * time). Below 1024 px it is a dialog over the call, and the chat drawer stays as it was. Closing it gives focus back to ⋮.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { PeopleWiring } from './use-call-screen-actions';

export interface RecordPanelWiring {
  open: boolean;
  show: () => void;
  /** Closed by its own close button, Escape, or a recording that started: focus goes back to ⋮. */
  close: () => void;
  /** Closed because another side panel opens: focus stays where the person pressed. */
  hide: () => void;
}

export function useRecordPanel(isDesktop: boolean, people: PeopleWiring, setChatOpen: (open: boolean) => void, root: RefObject<HTMLDivElement | null>): RecordPanelWiring {
  const [open, setOpen] = useState(false);
  const { close: closePeople } = people;
  const backToMore = useRef(false);
  // P1853: only once the panel is gone, with the start question it holds. An open question keeps focus inside itself, and
  // hands it back in a timer of its own when it goes, so this waits for that one.
  useEffect(() => {
    if (open || !backToMore.current) return;
    backToMore.current = false;
    const t = setTimeout(() => root.current?.querySelector<HTMLElement>('[data-testid="call-more"]')?.focus(), 0);
    return () => clearTimeout(t);
  }, [open, root]);
  const show = useCallback(() => {
    if (isDesktop) {
      closePeople();
      setChatOpen(false);
    }
    backToMore.current = false;
    setOpen(true);
  }, [isDesktop, closePeople, setChatOpen]);
  const close = useCallback(() => {
    backToMore.current = true;
    setOpen(false);
  }, []);
  const hide = useCallback(() => {
    backToMore.current = false;
    setOpen(false);
  }, []);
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
