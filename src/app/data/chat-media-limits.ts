/**
 * P1813: the limits and the exact words of photo attachments in chat. The server (the chat-media edge function and the
 * database) enforces the same numbers; the client uses them to resize before upload and to refuse early.
 */

export const MAX_ITEMS_PER_MESSAGE = 10;
/** The full image, JPEG. */
export const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
/** The thumbnail, JPEG. */
export const MAX_THUMB_BYTES = 300 * 1024;
/** The longest side of the uploaded image and of its thumbnail, in pixels. */
export const PHOTO_LONG_SIDE = 2048;
export const THUMB_LONG_SIDE = 480;

export const DAILY_LIMIT_MESSAGE = "You've shared a lot of photos today. Try again tomorrow.";
export const UNSUPPORTED_FORMAT_MESSAGE = "This photo's format isn't supported on this device. Try a JPEG or PNG.";
export const TOO_MANY_MESSAGE = 'You can send up to 10 photos at a time.';
export const REMOVED_ITEM_TEXT = 'Removed';
export const TOO_LARGE_MESSAGE = 'This photo is too large to send.';
export const SEND_FAILED_MESSAGE = 'Could not send your photos. Try again.';

/** The chat-list line of a media message with no caption. */
export function mediaListText(count: number): string {
  return count === 1 ? 'Photo' : `${count} photos`;
}
