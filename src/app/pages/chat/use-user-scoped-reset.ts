/**
 * @file use-user-scoped-reset.ts
 * @description What belongs to one signed-in person is dropped when the person changes: other people's drafts always, and on
 * sign-out (P1652) the previous person's reactions and link cards; on any change of person, the muted-alerts set, and a sign-in records a visit (P1810).
 */
import { useEffect } from 'react';
import { clearDraftsExcept } from './chat-hooks';
import { clearLinkCardCache } from './link-card-cache';
import { clearReactionStore } from './reaction-store';
import { noteClarityVisit } from '@/app/data/message-alerts';
import { ensureChatAlertMutesLoaded, resetChatAlertMutes } from './use-chat-alert-mutes';

export function useUserScopedReset(userId: string | null) {
  useEffect(() => {
    clearDraftsExcept(userId);
    // P1810: the muted-alerts set is one person's; drop it on any change of person, then read the new person's.
    resetChatAlertMutes();
    if (userId !== null) {
      ensureChatAlertMutesLoaded();
      // P1810: a signed-in load or a sign-in is a visit (resets the message-alert gap). The chat layer wraps every route,
      // so this runs on every page; the data layer throttles it to one call per 10 minutes.
      void noteClarityVisit();
    }
    if (userId === null) {
      clearReactionStore();
      clearLinkCardCache();
    }
  }, [userId]);
}
