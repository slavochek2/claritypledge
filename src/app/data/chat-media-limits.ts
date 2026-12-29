/**
 * P1813: the limits and the exact words of photo attachments in chat. The server (the chat-media edge function and the
 * database) enforces the same numbers; the client uses them to resize before upload and to refuse early.
 */

import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
export const MAX_ITEMS_PER_MESSAGE = 10;
/** The full image, JPEG. */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
/** The thumbnail, JPEG. */
export const MAX_THUMB_BYTES = 300 * 1024;
/** The longest side of the uploaded image and of its thumbnail, in pixels. */
export const PHOTO_LONG_SIDE = 2048;
export const THUMB_LONG_SIDE = 480;

export let DAILY_LIMIT_MESSAGE = follow(() => t`You've shared a lot of photos today. Try again tomorrow.`, (words) => { DAILY_LIMIT_MESSAGE = words; });
export let UNSUPPORTED_FORMAT_MESSAGE = follow(() => t`This photo's format isn't supported on this device. Try a JPEG or PNG.`, (words) => { UNSUPPORTED_FORMAT_MESSAGE = words; });
export let TOO_MANY_MESSAGE = follow(() => t`You can send up to 10 photos at a time.`, (words) => { TOO_MANY_MESSAGE = words; });
export let REMOVED_ITEM_TEXT = follow(() => t`Removed`, (words) => { REMOVED_ITEM_TEXT = words; });
export let TOO_LARGE_MESSAGE = follow(() => t`This photo is too large to send.`, (words) => { TOO_LARGE_MESSAGE = words; });
export let SEND_FAILED_MESSAGE = follow(() => t`Could not send your photos. Try again.`, (words) => { SEND_FAILED_MESSAGE = words; });

/** The chat-list line of a media message with no caption. */
export function mediaListText(count: number): string {
  return count === 1 ? t`Photo` : t`${count} photos`;
}
