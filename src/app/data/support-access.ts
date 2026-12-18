/**
 * P1555: who sees Support. Its own file because every menu asks, so this is in the code each opening of the app
 * downloads (P1587's size limit); the chat itself is in support.ts and loads with the Support page.
 */
import { supabase } from '@/lib/supabase';

export const SUPPORT_PATH = '/support';

export interface SupportAccess { visible: boolean; aiEnabled: boolean }
const NO_ACCESS: SupportAccess = { visible: false, aiEnabled: false };

let cached: { userId: string; access: Promise<SupportAccess> } | null = null;

/** Asked once per person and page load: the menus and the mirror chat read it on every screen. */
export function getSupportAccess(userId: string): Promise<SupportAccess> {
  if (cached?.userId !== userId) {
    const access = (async () => {
      const { data, error } = await supabase.rpc('support_my_access').maybeSingle();
      if (error) throw new Error(error.message);
      const row = data as { visible: boolean; ai_enabled: boolean } | null;
      return row ? { visible: row.visible, aiEnabled: row.ai_enabled } : NO_ACCESS;
    })().catch(() => {
      cached = null; // an unreadable answer hides Support now and is asked again next time
      return NO_ACCESS;
    });
    cached = { userId, access };
  }
  return cached.access;
}

export function resetSupportAccess(): void {
  cached = null;
}
