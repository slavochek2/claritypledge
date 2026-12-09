/** P1813: why a photo could not be prepared or sent. */
export type MediaFailure = 'unsupported_format' | 'too_large' | 'daily_limit' | 'not_member' | 'failed';

/** The uploaded photos of a send whose commit did not come back: hand it to the next attempt so it re-commits them without uploading again. */
export interface PhotoReceipt {
  conversationId: string;
  uploadIds: string[];
}

export class MediaError extends Error {
  constructor(
    readonly reason: MediaFailure,
    readonly status: number | null,
    message: string,
    /** Present when every photo is stored and only the commit failed. */
    readonly receipt?: PhotoReceipt,
  ) {
    super(message);
    this.name = 'MediaError';
  }
}
