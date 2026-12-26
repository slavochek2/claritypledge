// Parses /chats, /chats/archived, /chats/c/:conversationId, /chats/c/:conversationId/t/:rootId. Re-exported from chat-view-model.

export interface ChatRoute {
  conversationId: string | null;
  rootId: string | null;
}

export function parseChatRoute(pathname: string): ChatRoute {
  const m = /^\/chats\/c\/([^/]+)(?:\/t\/([^/]+))?\/?$/.exec(pathname);
  return { conversationId: m?.[1] ?? null, rootId: m?.[2] ?? null };
}

/** P1929: the archived chats, a page of the list. */
export const ARCHIVED = '/chats/archived';
export const isArchivedPath = (pathname: string) => pathname === ARCHIVED || pathname === `${ARCHIVED}/`;
