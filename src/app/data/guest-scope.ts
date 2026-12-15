/**
 * @file guest-scope.ts
 * @description P1809 D4: where a held account may be. Everything inside its meeting, nothing outside it. The server is the
 * boundary (it refuses a held account outside a meeting); this list only decides which screens the browser shows.
 */

import { chatPath } from '@/app/pages/chat/chat-view-model';

const ALLOWED_EXACT = ['/terms-of-service', '/privacy-policy', '/login', '/signup'];
const ALLOWED_PREFIXES = ['/m/', '/chats/c/', '/auth/'];

const trimSlash = (p: string) => p.replace(/\/+$/, '') || '/';

/** True when a held account may see this route. A meeting link, a chat of a meeting (and its threads), the legal pages and sign-in. */
export function isHeldAllowedPath(pathname: string): boolean {
  const path = trimSlash(pathname);
  return ALLOWED_EXACT.includes(path) || ALLOWED_PREFIXES.some((p) => path.startsWith(p) && path.length > p.length);
}

/** The conversation a `/chats/c/:id` path is in, or null. */
export function chatIdOfPath(pathname: string): string | null {
  const m = /^\/chats\/c\/([^/]+)/.exec(pathname);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

const KEY = 'cp-guest-meeting-chat';

/** The meeting chat a held account was last in, kept so "Sign up" can bring them back to it from any screen. */
export function rememberGuestChat(conversationId: string): void {
  try {
    localStorage.setItem(KEY, conversationId);
  } catch {
    // Storage is off: sign-up returns to the feed instead.
  }
}

/** The guest is out of that meeting chat (left, or the call ended): "Back" and the sign-up return go to the meeting link. */
export function forgetGuestChat(conversationId: string): void {
  try {
    if (localStorage.getItem(KEY) === conversationId) localStorage.removeItem(KEY);
  } catch {
    // Storage is off: nothing was kept.
  }
}

export function lastGuestChat(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

const CODE_KEY = 'cp-guest-meeting-code';

/** The meeting link code the door was used for: where a normal sign-in (another account) goes back to. */
export function rememberGuestCode(code: string): void {
  try {
    if (localStorage.getItem(CODE_KEY) !== code) localStorage.removeItem(KEY); // another meeting: never back to the last one's chat
    localStorage.setItem(CODE_KEY, code);
  } catch {
    // Storage is off: sign-in returns to the feed instead.
  }
}

export function lastGuestCode(): string | null {
  try {
    return localStorage.getItem(CODE_KEY);
  } catch {
    return null;
  }
}

/** Where a signed-up guest lands: the meeting's chat when known, else the meeting link (they were still waiting), else the feed. */
export function heldReturnPath(conversationId: string | null = lastGuestChat()): string {
  if (conversationId) return chatPath(conversationId);
  const code = lastGuestCode();
  return code ? `/m/${code}` : '/feed';
}
