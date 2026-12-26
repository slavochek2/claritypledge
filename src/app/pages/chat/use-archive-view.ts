/**
 * @file use-archive-view.ts
 * @description P1929: whether the list's column shows the Archived page, and the moves in and out of it.
 * With no chat open it is an address (/chats/archived), so a phone's Back walks chat, Archived, Chats. Beside an open chat
 * (desktop) the address names that chat, so the column only swaps its content and the chat stays open.
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useBack, useChatNavigate } from './chat-hooks';
import type { PressPoint } from './ArchivedChats';
import { ARCHIVED, isArchivedPath } from './chat-route';
import { routeLevel } from './chat-view-model';

export function useArchiveView() {
  const { pathname } = useLocation();
  const go = useChatNavigate();
  const back = useBack();
  const onList = routeLevel(pathname) === 'list';
  const atArchive = isArchivedPath(pathname);
  // What the column showed last: a chat opened from the Archived page keeps it beside the chat.
  const [kept, setKept] = useState(atArchive);
  if (onList && kept !== atArchive) setKept(atArchive);

  const shown = onList ? atArchive : kept;

  // Back from the Archived page, the keyboard is on the row that opened it.
  const row = useRef<HTMLButtonElement>(null);
  const wasShown = useRef(shown);
  const press = useRef<PressPoint | null>(null);
  useEffect(() => {
    if (wasShown.current && !shown) row.current?.focus({ preventScroll: true });
    wasShown.current = shown;
  }, [shown]);

  const open = (at: PressPoint) => {
    press.current = at;
    if (onList) go(ARCHIVED);
    else setKept(true);
  };
  const close = () => {
    if (onList) back();
    else setKept(false);
  };
  /** Read by the Archived page as it mounts: where the row was pressed; null when it was opened by its address. */
  const pressedAt = wasShown.current ? null : press.current;
  return { shown, open, close, row, pressedAt };
}
