/**
 * @file transcript-pending.ts
 * @description P1861: 'preparing' (the server has not yet chosen how the transcript is made) and 'processing' (the cleanup runs)
 * both mean "the text is not here yet". Kept apart from the data reads so a screen can ask without loading them.
 */
export const isTranscriptPending = (state: unknown): boolean => state === 'preparing' || state === 'processing';
