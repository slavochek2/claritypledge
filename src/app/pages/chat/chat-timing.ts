/**
 * @file chat-timing.ts
 * @description The chat list's timing: debounce, polls, read timeout and author retries (moved out of chat-provider.tsx
 * when P1711 grew it; importers read the constants from here).
 */

/** After a Realtime event: a full list read waits for this much quiet. */
export const REFRESH_DEBOUNCE_MS = 2000;
/**
 * Safety net, not the delivery path: while a conversation is open and the tab is in front, refetch
 * this often even if Realtime said nothing. A socket that died without telling anyone (a VPN or Wi-Fi
 * change) is only noticed by the library's heartbeat after up to a minute; this bounds how long a
 * message can stay invisible.
 */
export const SAFETY_POLL_MS = 60_000;
/** The list on screen with no conversation open: a quiet re-read this often while the tab is in front. */
export const LIST_POLL_MS = 120_000;
/** A list read that has not answered by now is called failed: an error with Retry, never an endless skeleton. */
export const LIST_READ_TIMEOUT_MS = 25_000;
/** P1521: how long a list read waits for the viewer's tags before it goes on with the markers it has. */
export const TAGS_READ_TIMEOUT_MS = 5_000;
/** A failed author read is retried this many times, waiting a little longer each time. */
export const AUTHOR_RETRIES = 4;
export const AUTHOR_RETRY_MS = 2000;
/** A name that has not loaded by now is shown from what the list already knows, else as "Unknown member". */
export const AUTHOR_SOFT_MS = 3000;
