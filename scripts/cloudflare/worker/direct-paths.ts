/**
 * P1990: folders Cloudflare serves straight from the build, without running the Worker. Those requests are
 * free and unlimited, which is the point: opening the app downloads hundreds of them.
 *
 * Only folders that hold plain files belong here: no page, no folder index, no redirect, no rewrite. sw.js,
 * the manifest and everything at the root go through the Worker, so their headers come from the live rules.
 * Must equal the "!" entries of run_worker_first in wrangler.jsonc (asserted by src/tests/p1990-cloudflare-host.test.ts).
 */
export const DIRECT_FOLDERS = ['assets', 'audio', 'banners', 'fonts', 'icons', 'sounds', 'support-videos'] as const;
