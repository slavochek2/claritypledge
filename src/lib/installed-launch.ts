/**
 * @file installed-launch.ts
 * @description P1587: the installed app opens `/?pwa=1` (the manifest's start_url), which tells the service worker
 * to open the installed version at once (src/pwa/workbox-config.ts, invariant 2b). Once the page has loaded the
 * parameter has done its job, so it is taken out of the address: a copied or shared link must not carry it, and
 * nothing else in the app reads it. index.html removes it before any script of the app runs (so the first-address
 * capture and analytics never see it) and records that it was there; this file reads that record.
 */
export const INSTALLED_LAUNCH_PARAM = 'pwa';

/** The same address without the launch parameter, or null when it has none. */
export function withoutInstalledLaunchParam(href: string): string | null {
  const url = new URL(href);
  if (url.searchParams.get(INSTALLED_LAUNCH_PARAM) !== '1') return null;
  url.searchParams.delete(INSTALLED_LAUNCH_PARAM);
  return url.pathname + url.search + url.hash;
}

/** Set by index.html's inline script when it removed the launch parameter (window.__installedLaunch). */
export function openedByInstalledLaunch(): boolean {
  return typeof window !== 'undefined' && (window as { __installedLaunch?: boolean }).__installedLaunch === true;
}

/** Safety net for a page served without index.html's inline script (tests, older precached shells do not apply). */
export function removeInstalledLaunchParam(): void {
  try {
    const next = withoutInstalledLaunchParam(window.location.href);
    if (next !== null) {
      (window as { __installedLaunch?: boolean }).__installedLaunch = true;
      window.history.replaceState(window.history.state, '', next);
    }
  } catch {
    /* the address keeps the parameter; nothing depends on it being gone */
  }
}
