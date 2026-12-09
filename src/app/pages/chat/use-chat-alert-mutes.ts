/**
 * P1810: the set of chats whose email alerts this person muted, shared by the chat list rows and the open conversation's header.
 * A module-level store (no provider needed): loaded once per signed-in person, updated optimistically, reverted with a toast on failure.
 */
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

/** Starts the one read of this person's mutes. ChatProvider calls it on sign-in, so the menu label is right when it first opens. */
export function ensureChatAlertMutesLoaded() {
  if (loadState !== 'idle') return;
  loadState = 'loading';
  const gen = generation;
  fetchMyAlertMutes().then(
    (ids) => {
      if (gen !== generation) return;
      // Keep any optimistic change made while the read was in flight.
      emit(new Set([...ids, ...muted]));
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
    const before = muted;
    const optimistic = new Set(before);
    if (next) optimistic.add(conversationId);
    else optimistic.delete(conversationId);
    emit(optimistic);
    try {
      await setChatAlertsMuted(conversationId, next);
    } catch {
      const reverted = new Set(muted);
      if (next) reverted.delete(conversationId);
      else reverted.add(conversationId);
      emit(reverted);
      toast.error(next ? 'Could not mute alerts.' : 'Could not unmute alerts.');
    }
  }, []);
  return { muted: set, setMuted };
}
