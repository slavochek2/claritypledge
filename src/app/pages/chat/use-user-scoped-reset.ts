/**
 * @file use-user-scoped-reset.ts
 * @description What belongs to one signed-in person is dropped when the person changes: other people's drafts always, and on
 * sign-out (P1652) the previous person's reactions and link cards; on any change of person, the muted-alerts set. While signed in,
 * a sign-in, a tab becoming visible and a window gaining focus each record a visit (P1810).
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
    if (userId === null) {
      clearReactionStore();
      clearLinkCardCache();
      return undefined;
    }
    ensureChatAlertMutesLoaded();
    // P1810: a signed-in load, a tab coming back to the front and a focused window are visits (they reset the message-alert gap).
    // The chat layer wraps every route; the data layer throttles the calls (2 minutes in the browser, 5 on the server).
    const onVisible = () => {
      if (document.visibilityState === 'visible') void noteClarityVisit(userId);
    };
    const onFocus = () => void noteClarityVisit(userId);
    void noteClarityVisit(userId);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, [userId]);
}
