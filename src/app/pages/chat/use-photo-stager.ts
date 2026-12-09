/**
 * @file use-photo-stager.ts
 * @description P1813: the photos waiting in a composer. `add` takes files (at most 10 per message), prepares each one
 * (resized JPEG + thumbnail) in the background, and `send(caption)` uploads them and posts ONE message. A failed send keeps
 * the photos so Retry sends the same set again (re-committing without uploading when every upload had already succeeded).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_ITEMS_PER_MESSAGE, MediaError, isRetryableFailure, TOO_MANY_MESSAGE, preparePhoto, sendPhotos,
  type PhotoReceipt, type PreparedPhoto,
} from '@/app/data/chat-media-service';
import { useChat } from './chat-state';

export type StagedStatus = 'preparing' | 'ready' | 'uploading' | 'done' | 'failed';

export interface StagedPhoto {
  key: string;
  previewUrl: string | null;
  status: StagedStatus;
  /** Why this one cannot be sent (its format is not readable here). */
  error?: string;
}

export interface PhotoStager {
  items: StagedPhoto[];
  /** An upload is under way. */
  busy: boolean;
  /** At least one photo is still being resized. */
  preparing: boolean;
  /** The last problem to show above the tiles: too many photos, or why the send failed. */
  notice: string | null;
  /** The failed send can be tried again with Retry (a daily limit or a refusal cannot). */
  retryable: boolean;
  add: (files: File[]) => void;
  remove: (key: string) => void;
  /** Resolves true when the message was posted, false when nothing was (the caption then goes back to the field). */
  send: (caption: string | null) => Promise<boolean>;
}

interface Entry extends StagedPhoto {
  prepared?: PreparedPhoto;
}

function previewOf(file: File): string | null {
  return typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : null;
}

function release(entries: Entry[]) {
  for (const e of entries) if (e.previewUrl && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(e.previewUrl);
}

/**
 * @param conversationId the chat (or thread) the photos go to
 * @param opts.threadRootId set inside a thread panel
 * @param opts.replyToId the pending reply, if any
 * @param opts.onSent runs once the message was accepted (clears a pending reply)
 */
export function usePhotoStager(
  conversationId: string,
  opts: { threadRootId?: string; replyToId?: string; onSent?: () => void } = {},
): PhotoStager {
  const { resync } = useChat();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryable, setRetryable] = useState(false);
  const live = useRef(entries);
  live.current = entries;
  const latest = useRef({ ...opts, conversationId });
  latest.current = { ...opts, conversationId };
  // One send's identity and, once its uploads are all stored, their receipt: both survive a Retry and end with the photo set.
  const attempt = useRef<{ clientId: string; receipt?: PhotoReceipt } | null>(null);
  const files = useRef(new Map<string, File>());
  // Photos are prepared one at a time: decoding several full-size camera photos at once can exhaust a phone's memory, which
  // would report valid photos as unreadable. Each step settles (never rejects), so one bad photo does not stop the queue.
  const queue = useRef<Promise<void>>(Promise.resolve());

  // Another chat's photos never ride along: a conversation switch (or leaving the chat) drops what was staged.
  useEffect(() => () => {
    release(live.current);
    files.current.clear();
    attempt.current = null;
    setEntries([]);
    setNotice(null);
  }, [conversationId]);

  const patch = useCallback((key: string, change: Partial<Entry>) => {
    setEntries((list) => list.map((e) => (e.key === key ? { ...e, ...change } : e)));
  }, []);

  const add = useCallback((picked: File[]) => {
    const room = MAX_ITEMS_PER_MESSAGE - live.current.length;
    const take = picked.slice(0, Math.max(0, room));
    setNotice(picked.length > take.length ? TOO_MANY_MESSAGE : null);
    setRetryable(false);
    attempt.current = null;
    if (take.length === 0) return;
    const fresh: Entry[] = take.map((file) => {
      const key = crypto.randomUUID();
      files.current.set(key, file);
      return { key, previewUrl: previewOf(file), status: 'preparing' };
    });
    live.current = [...live.current, ...fresh];
    setEntries(live.current);
    const prepareOne = (key: string): Promise<void> => {
      const file = files.current.get(key);
      if (!file) return Promise.resolve(); // removed, or the chat changed, before its turn
      return preparePhoto(file).then(
        (prepared) => patch(key, { prepared, status: 'ready' }),
        (e) => {
          const error = e instanceof MediaError ? e.message : 'This photo could not be read.';
          patch(key, { status: 'failed', error });
          setNotice(error);
        },
      );
    };
    for (const entry of fresh) queue.current = queue.current.then(() => prepareOne(entry.key));
  }, [patch]);

  const remove = useCallback((key: string) => {
    const gone = live.current.find((e) => e.key === key);
    if (gone) release([gone]);
    files.current.delete(key);
    attempt.current = null;
    setRetryable(false);
    live.current = live.current.filter((e) => e.key !== key);
    setNotice(live.current.find((e) => e.error)?.error ?? null);
    setEntries(live.current);
  }, []);

  const send = useCallback(async (caption: string | null): Promise<boolean> => {
    const list = live.current;
    const blocked = list.find((e) => !e.prepared);
    if (blocked) {
      setNotice(blocked.error ?? 'Your photos are still being prepared.');
      return false;
    }
    const { conversationId: cid, threadRootId, replyToId } = latest.current;
    attempt.current ??= { clientId: crypto.randomUUID() };
    const sendAttempt = attempt.current;
    setNotice(null);
    setRetryable(false);
    setSending(true);
    // Only the photos in this send change. Photos picked while it runs stay staged for the next message.
    const sent = new Set(list.map((e) => e.key));
    setEntries((l) => l.map((e) => (sent.has(e.key) ? { ...e, status: 'uploading' as const } : e)));
    try {
      await sendPhotos(cid, list.map((e) => e.prepared as PreparedPhoto), {
        body: caption,
        threadRootId,
        replyToId,
        clientId: sendAttempt.clientId,
        resume: sendAttempt.receipt,
        onProgress: (index, state) => {
          const target = list[index];
          if (target) patch(target.key, { status: state === 'done' ? 'done' : state });
        },
      });
      release(live.current.filter((e) => sent.has(e.key)));
      for (const key of sent) files.current.delete(key);
      attempt.current = null;
      live.current = live.current.filter((e) => !sent.has(e.key));
      setEntries(live.current);
      latest.current.onSent?.();
      resync();
      return true;
    } catch (e) {
      const failure = e instanceof MediaError ? e : null;
      // Always replaced: a failure without a receipt (an expired upload) must not leave an older one to resume from.
      sendAttempt.receipt = failure?.receipt;
      setNotice(failure?.message ?? 'Could not send your photos. Try again.');
      setRetryable(isRetryableFailure(failure));
      setEntries((l) => l.map((x) => (sent.has(x.key) ? { ...x, status: 'failed' as const } : x)));
      return false;
    } finally {
      setSending(false);
    }
  }, [patch, resync]);

  return {
    items: entries.map(({ key, previewUrl, status, error }) => ({ key, previewUrl, status, error })),
    busy: sending,
    preparing: entries.some((e) => e.status === 'preparing'),
    notice,
    retryable,
    add,
    remove,
    send,
  };
}

/** A conversation composer's photos: none in the mirror chat, which takes no photos. */
export function useConversationPhotos(
  conversationId: string, kind: string, replyTo: { id: string } | null, onSent: () => void,
): PhotoStager | undefined {
  const stager = usePhotoStager(conversationId, { replyToId: replyTo?.id, onSent });
  return kind === 'mirror' ? undefined : stager;
}
