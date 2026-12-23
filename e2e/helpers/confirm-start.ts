/**
 * @file confirm-start.ts
 * @description P1857 round 12, D128: whoever would start AI transcription in a call is asked first. This answers Start.
 */
import type { Page } from '@playwright/test';

export const confirmStart = (page: Page) => page.getByTestId('transcribe-start-confirm').click({ timeout: 20_000 });
