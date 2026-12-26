/** @file use-room-thread.ts @description P1908: whether the chat panel shows the breakout room's thread. Back leaves it for as
 *  long as the panel stays open; another room shows its own. */
import { useCallback, useState } from 'react';
import type { ScreenModel } from '../call-screen-model';

export function useRoomThread(summary: ScreenModel['chat'], rootId: string | null, chatsPlace: boolean) {
  const [left, setLeft] = useState<string | null>(null);
  const [room, setRoom] = useState(rootId);
  if (room !== rootId) { // another room, or this one again: its thread opens
    setRoom(rootId);
    setLeft(null);
  }
  const onBack = useCallback(() => setLeft(rootId), [rootId]);
  return summary && rootId && chatsPlace && left !== rootId ? { summary, rootId, onBack } : null;
}
