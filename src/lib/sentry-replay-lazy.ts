/**
 * @file sentry-replay-lazy.ts
 * @description P1587: Sentry's session replay, loaded after the app opens instead of inside the main file.
 * The only file that names replayIntegration, so the build puts the replay code in this file's own chunk.
 * Settings unchanged from main.tsx before P1587: on-error buffer only, all text masked, all media blocked.
 */
import * as Sentry from '@sentry/react';

export function addSentryReplay(): void {
  Sentry.addIntegration(
    Sentry.replayIntegration({
      // Privacy: Mask all text and block media in replays
      maskAllText: true,
      blockAllMedia: true,
    }),
  );
}
