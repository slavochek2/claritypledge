/**
 * @file app-version-line.tsx
 * @description The installed Android app's version, at the bottom of Settings, so a person reporting a problem can
 * name it. Nothing on the website: it updates itself, so there is no version to report.
 */
import { useSyncExternalStore } from "react";
import { getStoreAppInfo, subscribeStoreApp } from "@/lib/store-app";

export function AppVersionLine() {
  const version = useSyncExternalStore(subscribeStoreApp, () => getStoreAppInfo()?.version ?? null);
  if (!version) return null;
  return (
    <p className="mt-8 select-text text-center text-xs text-muted-foreground">ClarityPledge for Android {version}</p>
  );
}
