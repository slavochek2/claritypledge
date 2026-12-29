/**
 * @file use-photo-stager.ts
 * @description P1813: the photos waiting in a composer. `add` takes files (at most 10 per message), prepares each one
 * (resized JPEG + thumbnail) in the background, and `send(caption)` uploads them and posts ONE message. A failed send keeps
 * the photos so Retry sends the same set again (re-committing without uploading when every upload had already succeeded).
 */
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_ITEMS_PER_MESSAGE, MediaError, isRetryableFailure, TOO_MANY_MESSAGE, preparePhoto, sendPhotos,
  type PhotoReceipt, type PreparedPhoto,
} from '@/app/data/chat-media-service';
import { useChat } from './chat-state';

/** Shown when photos are picked while a send is still under way. */
export let WAIT_FOR_SEND_MESSAGE = follow(() => t`Wait until these photos are sent, then add more.`, (words) => { WAIT_FOR_SEND_MESSAGE = words; });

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
  // The one copy every handler reads and writes (`commit`); React state follows it. A handler reading state between renders
  // would see a list older than the last write and overwrite it.
  const live = useRef<Entry[]>([]);
  const latest = useRef({ ...opts, conversationId });
  latest.current = { ...opts, conversationId };
  // One send's identity and, once its uploads are all stored, their receipt. Both belong to that exact photo set: a Retry of the
  // same photos reuses them, and any other set (a photo added or removed since) is a new send.
  const attempt = useRef<{ clientId: string; keys: string; receipt?: PhotoReceipt } | null>(null);
  // A send in flight owns its photo set until it settles: photos picked meanwhile would change what a Retry sends.
  const inFlight = useRef(false);
  const files = useRef(new Map<string, File>());
  // Photos are prepared one at a time: decoding several full-size camera photos at once can exhaust a phone's memory, which
  // would report valid photos as unreadable. Each step settles (never rejects), so one bad photo does not stop the queue.
  const queue = useRef<Promise<void>>(Promise.resolve());

  // Another chat's photos never ride along: a conversation switch (or leaving the chat) drops what was staged.
  useEffect(() => () => {
    release(live.current);
    files.current.clear();
    attempt.current = null;
    live.current = [];
    setEntries([]);
    setNotice(null);
  }, [conversationId]);

  const commit = useCallback((next: Entry[]) => {
    live.current = next;
    setEntries(next);
  }, []);

  const patch = useCallback((key: string, change: Partial<Entry>) => {
    commit(live.current.map((e) => (e.key === key ? { ...e, ...change } : e)));
  }, [commit]);

  const mark = useCallback((keys: Set<string>, status: StagedStatus) => {
    commit(live.current.map((e) => (keys.has(e.key) ? { ...e, status } : e)));
  }, [commit]);

  const add = useCallback((picked: File[]) => {
    if (inFlight.current) {
      setNotice(WAIT_FOR_SEND_MESSAGE);
      return;
    }
    const room = MAX_ITEMS_PER_MESSAGE - live.current.length;
    const take = picked.slice(0, Math.max(0, room));
    setNotice(picked.length > take.length ? TOO_MANY_MESSAGE : null);
    setRetryable(false);
    if (take.length === 0) return;
    const fresh: Entry[] = take.map((file) => {
      const key = crypto.randomUUID();
      files.current.set(key, file);
      return { key, previewUrl: previewOf(file), status: 'preparing' };
    });
    commit([...live.current, ...fresh]);
    const prepareOne = (key: string): Promise<void> => {
      const file = files.current.get(key);
      if (!file) return Promise.resolve(); // removed, or the chat changed, before its turn
      return preparePhoto(file).then(
        (prepared) => patch(key, { prepared, status: 'ready' }),
        (e) => {
          const error = e instanceof MediaError ? e.message : t`This photo could not be read.`;
          patch(key, { status: 'failed', error });
          setNotice(error);
        },
      );
    };
    for (const entry of fresh) queue.current = queue.current.then(() => prepareOne(entry.key));
  }, [commit, patch]);

  const remove = useCallback((key: string) => {
    const gone = live.current.find((e) => e.key === key);
    if (gone) release([gone]);
    files.current.delete(key);
    setRetryable(false);
    commit(live.current.filter((e) => e.key !== key));
    setNotice(live.current.find((e) => e.error)?.error ?? null);
  }, [commit]);

  const send = useCallback(async (caption: string | null): Promise<boolean> => {
    const list = live.current;
    const blocked = list.find((e) => !e.prepared);
    if (blocked) {
      setNotice(blocked.error ?? t`Your photos are still being prepared.`);
      return false;
    }
    const { conversationId: cid, threadRootId, replyToId } = latest.current;
    const keys = list.map((e) => e.key).join(' ');
    if (attempt.current?.keys !== keys) attempt.current = { clientId: crypto.randomUUID(), keys };
    const sendAttempt = attempt.current;
    setNotice(null);
    setRetryable(false);
    setSending(true);
    inFlight.current = true;
    const sent = new Set(list.map((e) => e.key));
    mark(sent, 'uploading');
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
      if (attempt.current === sendAttempt) attempt.current = null;
      commit(live.current.filter((e) => !sent.has(e.key)));
      setNotice(null);
      latest.current.onSent?.();
      resync();
      return true;
    } catch (e) {
      const failure = e instanceof MediaError ? e : null;
      // Always replaced: a failure without a receipt (an expired upload) must not leave an older one to resume from.
      sendAttempt.receipt = failure?.receipt;
      setNotice(failure?.message ?? t`Could not send your photos. Try again.`);
      setRetryable(isRetryableFailure(failure));
      mark(sent, 'failed');
      return false;
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  }, [commit, mark, patch, resync]);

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
