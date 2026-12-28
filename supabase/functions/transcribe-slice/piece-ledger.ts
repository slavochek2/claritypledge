/**
 * P1861: the per-piece ledger of transcribe-slice. Every accepted live piece (13 s slice) of a run leaves one row, so the
 * server can answer "did every piece of this microphone arrive, and did the last one?". Silent and duplicate pieces
 * count as received. A missing row reads as a lost piece, which sends the session to the cleanup: the safe direction.
 */
import type { PieceInfo } from './validate.ts';

export type { PieceInfo };

/**
 * A closing piece (the run's final piece, or one still queued when it stopped) is accepted this long after the room or
 * the member's capture ended, because it was recorded before the end. Mirrors gcs-signed-url LATE_UPLOAD_GRACE_MS: the
 * archive's last chunk gets the same grace for the same reason. A piece that is not closing gets 410 at once.
 */
export const LATE_PIECE_GRACE_MS = 120_000;

/** The run fields of a parsed request, or null (a warmup, or an old-shape slice). */
export function pieceOf(parsed: { kind: string; piece?: PieceInfo | null }): PieceInfo | null {
  return parsed.piece ?? null;
}

/** When a closing piece was received (it may be let in after the end), or null for every other request. */
export function closingTime(piece: PieceInfo | null, receivedAt: Date): Date | null {
  return piece?.closing ? receivedAt : null;
}

export type PieceOutcome = 'stored' | 'silent' | 'duplicate' | 'end';

export interface RecordedPiece {
  memberId: string;
  runId: string;
  sequence: number;
  endMs: number;
  audioMs: number;
  last: boolean;
  outcome: PieceOutcome;
  messageId: string | null;
  receivedAt: string;
  place: string | null;
}

export type RecordPiece = (p: RecordedPiece) => Promise<void>;

/** The live answer never waits longer than this for the ledger. A row that is then missing reads as a lost piece. */
export const LEDGER_WAIT_MS = 2_000;

async function bounded<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('ledger timed out')), ms); });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** When the piece's audio had ended, at the latest: the request's arrival less the time the device held the piece. */
export function spokenBy(piece: PieceInfo | null, receivedAt: Date): string {
  return new Date(receivedAt.getTime() - (piece?.ageMs ?? 0)).toISOString();
}

export interface PreviousTextDeps {
  getPreviousText: (memberId: string) => Promise<string | null>;
  getPieceText?: (memberId: string, runId: string, sequence: number) => Promise<string | null>;
}

/**
 * The text a piece's lead-in second may repeat. That second comes from the piece right before it in the SAME run, so only
 * that piece's line is compared, and only when something was said in that second (lead-in.ts). Against the member's last stored line (the rule for a slice without run fields), a real
 * "Yes" after a silent piece or an unmute was deleted as a repeat. Unknown means nothing is stripped: a doubled word is
 * visible and harmless, a deleted one is neither.
 */
export async function previousTextOf(
  deps: PreviousTextDeps, memberId: string, piece: PieceInfo | null, sequence: number, leadInSilent: () => boolean,
): Promise<string | null> {
  if (!piece || !deps.getPieceText) return deps.getPreviousText(memberId);
  if (sequence === 0 || leadInSilent()) return null;
  try {
    return await bounded(deps.getPieceText(memberId, piece.runId, sequence - 1), LEDGER_WAIT_MS);
  } catch (err) {
    console.error('[transcribe-slice] previous piece read failed:', err);
    return null;
  }
}

/** Writes one ledger row. A throw is logged and swallowed: the response to the client never depends on the ledger. */
export async function recordPieceSafely(
  record: RecordPiece | undefined,
  piece: PieceInfo | null,
  fields: { memberId: string; sequence: number; audioMs: number; outcome: PieceOutcome; messageId: string | null; receivedAt: string },
): Promise<void> {
  if (!record || !piece) return;
  // A stored line with no message id cannot be tied to its text: record nothing, the worker cleans up.
  if (fields.outcome === 'stored' && typeof fields.messageId !== 'string') return;
  try {
    await bounded(record({
      memberId: fields.memberId,
      runId: piece.runId,
      sequence: fields.sequence,
      endMs: piece.endMs,
      audioMs: fields.audioMs,
      last: piece.last,
      outcome: fields.outcome,
      messageId: fields.messageId,
      receivedAt: fields.receivedAt,
      place: piece.place,
    }), LEDGER_WAIT_MS);
  } catch (err) {
    console.error('[transcribe-slice] piece ledger write failed:', err);
  }
}

/** A transcription answer. `complete` is false when the model did not finish it, so missing words must not read as silence. */
export interface TranscriptAnswer {
  text: string;
  complete: boolean;
}

/**
 * Reads the transcription model's answer. THE TRANSCRIPT IS NOT AT `parts[0].text`: this model returns it as
 * `parts[0].audioTranscription.text`, and reading the wrong field is the worst possible bug here, since it yields undefined,
 * which is indistinguishable from silence. Measured against the live API 2026-09-08; `.text` stays as a fallback.
 *
 * An empty text IS a legitimate result (silence: a candidate with STOP and no content, measured), never an error. But no
 * candidate, a finish other than STOP (a safety block, the token limit), or content in a shape this does not read is not
 * silence: the live text shows what there is and the piece is not complete. The exception is the token limit (P1907): ours
 * is far above real speech, so that text is one phrase repeated. It is dropped, and the piece still reads as lost.
 */
export function readTranscriptAnswer(payload: unknown): TranscriptAnswer {
  const candidate = (payload as {
    candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: unknown; audioTranscription?: { text?: unknown } }> } }>;
  } | null)?.candidates?.[0];
  const content = candidate?.content;
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  // silence: no content at all, nothing in it but its role, or an empty list of parts
  const silent = parts.length === 0 && Object.entries(content ?? {}).every(([key, value]) => key === 'role' || (key === 'parts' && Array.isArray(value)));
  if (candidate?.finishReason === 'MAX_TOKENS') {
    console.error('[transcribe-slice] answer hit the output limit, text dropped');
    return { text: '', complete: false };
  }
  const text = parts[0]?.audioTranscription?.text ?? parts[0]?.text;
  return {
    text: typeof text === 'string' ? text.trim() : '',
    complete: candidate?.finishReason === 'STOP' && (silent || (parts.length === 1 && typeof text === 'string')),
  };
}
