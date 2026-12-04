/**
 * @file push-registration.ts
 * @description P1738 Solution 3: inside the store app, a signed-in person's phone registers its push token,
 * so a call can reach it later (Part B sends). Registered at most once per account per page load, and only
 * when notifications are allowed (Android issues a token even without permission). The server ties the row
 * to this sign-in session, re-points a token another account held, and drops rows whose session ended.
 */
import { supabase } from '@/lib/supabase';
import { getStoreAppInfo } from '@/lib/store-app';

type AppInfo = { version?: unknown; notificationsEnabled?: unknown; token?: unknown };
type StoreShell = { getInfo?: (opts: { token: boolean }) => Promise<AppInfo> };

export type RegisterResult = 'registered' | 'already' | 'skipped' | 'failed';

let registeredFor: string | null = null;

export async function registerThisPhone(userId: string | null): Promise<RegisterResult> {
  const app = getStoreAppInfo();
  if (!userId || !app || app.shell !== 'capacitor') return 'skipped';
  if (registeredFor === userId) return 'already';
  const shell = (window as unknown as { Capacitor?: { Plugins?: { StoreShell?: StoreShell } } }).Capacitor?.Plugins?.StoreShell;
  let info: AppInfo | undefined;
  try {
    info = await shell?.getInfo?.({ token: true });
  } catch {
    return 'skipped'; // the app refused (not the trusted page) or has no bridge
  }
  if (!info || info.notificationsEnabled !== true || typeof info.token !== 'string' || !info.token) return 'skipped';
  const version = typeof info.version === 'string' ? info.version : null;
  const { error } = await supabase.rpc('register_push_token', { p_token: info.token, p_shell: 'capacitor', p_app_version: version });
  if (error) return 'failed';
  registeredFor = userId;
  return 'registered';
}

export function __resetPushRegistrationForTests(): void {
  registeredFor = null;
}
