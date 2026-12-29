/**
 * P1810: the set of chats whose email alerts this person muted, shared by the chat list rows and the open conversation's header.
 * A module-level store (no provider needed): loaded once per signed-in person, updated optimistically, reverted with a toast on failure.
 */
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { fetchMyAlertMutes, setChatAlertsMuted } from '@/app/data/message-alerts';

let muted: ReadonlySet<string> = new Set();
let loadState: 'idle' | 'loading' | 'done' = 'idle';
const listeners = new Set<() => void>();

function emit(next: ReadonlySet<string>) {
  muted = next;
  listeners.forEach((l) => l());
}

// Bumped on every reset, so a read that started for the previous person cannot land after it.
let generation = 0;
// Latest toggle number per chat: a slow failing request must not undo a later toggle of the same chat.
const toggleSeq = new Map<string, number>();
// Chats toggled while the first read was in flight.
const changedDuringLoad = new Set<string>();

/** Starts the one read of this person's mutes. ChatProvider calls it on sign-in, so the menu label is right when it first opens. */
export function ensureChatAlertMutesLoaded() {
  if (loadState !== 'idle') return;
  loadState = 'loading';
  const gen = generation;
  fetchMyAlertMutes().then(
    (ids) => {
      if (gen !== generation) return;
      // A chat toggled while the read was in flight keeps its in-memory value; the rest follows the server.
      const merged = new Set(ids);
      for (const c of changedDuringLoad) {
        if (muted.has(c)) merged.add(c);
        else merged.delete(c);
      }
      changedDuringLoad.clear();
      emit(merged);
      loadState = 'done';
    },
    () => {
      if (gen === generation) loadState = 'idle'; // try again on the next use
    },
  );
}

/** Forget everything: on sign-out (useUserScopedReset), and between tests. */
export function resetChatAlertMutes() {
  generation += 1;
  loadState = 'idle';
  toggleSeq.clear();
  changedDuringLoad.clear();
  emit(new Set());
}

export function useChatAlertMutes() {
  const set = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => muted,
  );
  useEffect(ensureChatAlertMutesLoaded, []);
  const setMuted = useCallback(async (conversationId: string, next: boolean) => {
    const optimistic = new Set(muted);
    if (next) optimistic.add(conversationId);
    else optimistic.delete(conversationId);
    const gen = generation;
    const seq = (toggleSeq.get(conversationId) ?? 0) + 1;
    toggleSeq.set(conversationId, seq);
    if (loadState === 'loading') changedDuringLoad.add(conversationId);
    emit(optimistic);
    try {
      await setChatAlertsMuted(conversationId, next);
    } catch {
      if (gen !== generation) return; // signed out or another person: nothing of this call's to undo
      if (toggleSeq.get(conversationId) !== seq) return; // a later toggle owns this chat now
      const reverted = new Set(muted);
      if (next) reverted.delete(conversationId);
      else reverted.add(conversationId);
      emit(reverted);
      toast.error(next ? t`Could not mute alerts.` : t`Could not unmute alerts.`);
    }
  }, []);
  return { muted: set, setMuted };
}
