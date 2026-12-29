/**
 * @file composer-photos.ts
 * @description P1813: what the composer derives from its staged photos, kept out of Composer's body.
 */
import { t } from '@lingui/core/macro';
import type { Shareable } from '@/app/data/chat-ui-helpers';
import type { PhotoStager } from './use-photo-stager';

/** A private ask (privateTo) is words for one person only: photos staged before it stay put and come back when it ends. */
export function photosFor(photos: PhotoStager | undefined, privateTo: unknown): PhotoStager | undefined {
  return privateTo ? undefined : photos;
}

/**
 * Whether sendable photos are staged (unreadable ones do not count), and the send slot's status text: a caller's own `waiting` wins; otherwise, while photos
 * upload or resize, the slot reads a status (never a disabled button).
 */
export function composerPhotoState(photos: PhotoStager | undefined, waiting: string | undefined): { hasPhotos: boolean; waiting: string | undefined } {
  if (!photos) return { hasPhotos: false, waiting };
  const status = photos.busy ? t`Sending…` : photos.preparing ? t`Preparing…` : undefined;
  return { hasPhotos: photos.items.some((i) => !i.error), waiting: waiting ?? status };
}

/**
 * Staged photos go as one photo message with the text as its caption; otherwise the composer's own send runs.
 * A staged Clarity item rides after them as its own message, and only once the photos were posted (else it stays staged).
 */
export function sendFromComposer(
  photos: PhotoStager | undefined,
  onSend: (body: string | null, attachment: Shareable | null) => unknown,
  body: string | null,
  staged: Shareable | null,
): unknown {
  if (!photos || photos.items.length === 0) return onSend(body, staged);
  const sent = photos.send(body);
  if (!staged) return sent;
  return sent.then((ok) => {
    if (ok) onSend(null, staged);
    return ok;
  });
}

/** Something besides words that makes a message on its own: a staged attachment, a quote, or photos. */
export function carriesContent(staged: Shareable | null, quoteSendable: boolean, hasPhotos: boolean): boolean {
  return !!staged || quoteSendable || hasPhotos;
}
