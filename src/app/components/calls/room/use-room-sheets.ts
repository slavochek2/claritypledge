/**
 * @file use-room-sheets.ts
 * @description P1857: what can be open over or beside the call: More and what it opens, the people list, the Record panel,
 * "Who should listen?" and the chat. One at a time: opening one closes the others. The chat alone is only covered, so what
 * is open in it stays as it was.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { PeopleWiring } from '../use-call-screen-actions';
import type { RecordPanelWiring } from '../use-record-panel';
import type { RoomAsk } from '../use-room-ask';

export type RoomSheet = 'more' | 'devices' | 'rounds';

export interface RoomSheets {
  open: RoomSheet | null;
  show: (sheet: RoomSheet) => void;
  /** Focus goes back to More. */
  close: () => void;
  /** Closed because something else opens: focus stays where the person pressed. */
  hide: () => void;
}

/** Focus follows the person when what they pressed, or stood in, goes away: to the first of these that is there afterwards. */
export function focusSoon(root: RefObject<HTMLElement | null>, ...testIds: string[]) {
  setTimeout(() => {
    for (const id of testIds) {
      const to = root.current?.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      to?.focus();
      if (to && document.activeElement === to) return;
    }
  }, 0);
}

export function useRoomSheets(inCall: boolean, root: RefObject<HTMLDivElement | null>): RoomSheets {
  const [open, setOpen] = useState<RoomSheet | null>(null);
  const hide = useCallback(() => setOpen(null), []);
  const close = useCallback(() => {
    setOpen(null);
    root.current?.querySelector<HTMLElement>('[data-testid="call-more"]')?.focus();
  }, [root]);
  return { open: inCall ? open : null, show: setOpen, close, hide };
}

export interface RoomPanels {
  sheets: RoomSheets;
  people: PeopleWiring;
  record: RecordPanelWiring;
  /** Something stands where the chat does, over it. */
  covering: boolean;
  /** Closes what covers the chat; focus stays where the person pressed. */
  uncover: () => void;
  /** "Who should listen?" closed by the person: focus goes back to the ask. */
  closeWho: () => void;
}

export function useRoomPanels({ sheets, people, record, ask, isDesktop, root }: {
  sheets: RoomSheets; people: PeopleWiring; record: RecordPanelWiring; ask: RoomAsk; isDesktop: boolean; root: RefObject<HTMLDivElement | null>;
}): RoomPanels {
  const all = [
    { name: 'sheet', open: sheets.open !== null, hide: sheets.hide },
    { name: 'people', open: people.open, hide: people.hide },
    { name: 'record', open: record.open, hide: record.hide },
    { name: 'who', open: ask.whoTopic !== null, hide: ask.closeWho },
  ];
  const now = useRef(all);
  now.current = all;
  const was = useRef<Record<string, boolean>>({});
  const opened = all.map((p) => p.open).join();
  useEffect(() => {
    const fresh = now.current.find((p) => p.open && !was.current[p.name]);
    was.current = Object.fromEntries(now.current.map((p) => [p.name, p.open]));
    if (fresh) for (const p of now.current) if (p.open && p !== fresh) p.hide();
  }, [opened]);
  const uncover = useCallback(() => { for (const p of now.current) if (p.open) p.hide(); }, []);
  // Below the desktop width the Record panel is a dialog, which covers nothing of the layout.
  const covering = all.some((p) => p.open && (isDesktop || p.name !== 'record'));
  const hideWho = ask.closeWho;
  const closeWho = useCallback(() => { hideWho(); focusSoon(root, 'call-request-to-listen', 'call-chat'); }, [hideWho, root]);
  return { sheets, people, record, covering, uncover, closeWho };
}
