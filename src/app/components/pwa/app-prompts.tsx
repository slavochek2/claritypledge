/**
 * @file app-prompts.tsx
 * @description The app-wide update prompts, mounted once from App.tsx: the site's new-version toast
 * (P1416) and the store app's "please update" screen (P1738 Solution 7).
 */
import { AppUpdatePrompt } from '@/app/components/pwa/app-update-prompt';
import { StoreAppUpdateGate } from '@/app/components/pwa/store-app-update-gate';

export function AppPrompts() {
  return (
    <>
      <AppUpdatePrompt />
      <StoreAppUpdateGate />
    </>
  );
}
