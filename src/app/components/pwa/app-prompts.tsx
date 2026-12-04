/**
 * @file app-prompts.tsx
 * @description The app-wide update prompts, mounted once from App.tsx: the site's new-version toast
 * (P1416), the store app's "please update" screen (P1738 Solution 7) and its phone registration
 * (P1738 Solution 3).
 */
import { AppUpdatePrompt } from '@/app/components/pwa/app-update-prompt';
import { StoreAppUpdateGate } from '@/app/components/pwa/store-app-update-gate';
import { StoreAppPushRegistration } from '@/app/components/pwa/store-app-push-registration';

export function AppPrompts() {
  return (
    <>
      <AppUpdatePrompt />
      <StoreAppUpdateGate />
      <StoreAppPushRegistration />
    </>
  );
}
