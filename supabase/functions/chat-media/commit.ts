/**
 * P1813: mode `commit`: turn the caller's stored uploads into one message.
 *
 * Steps, in order: parse the request; ask the database which uploads are the caller's (a foreign or missing id is a
 * 403 before any storage call); replay a commit that already happened; read, check, strip and store each photo; post
 * the message as the caller; then delete the pending copies (best effort: the bucket lifecycle is the net).
 */
import { ERR } from './errors.ts';
import { isUuid, optionalUuid, pendingKey, permanentKey } from './input.ts';
import { inspectAndStripJpeg } from './jpeg.ts';
import {
  MAX_BODY_CHARS, MAX_ITEMS_PER_MESSAGE, MAX_PHOTO_BYTES, MAX_THUMB_BYTES, refusal,
  type CommitItem, type HandlerDeps, type Json, type PendingRow,
} from './types.ts';

interface CommitRequest {
  conversationId: string;
  ids: string[];
  clientId: string;
  text: string | null;
  threadRootId: string | null;
  replyToId: string | null;
}

/** The request, or the response that refuses it. */
function parseCommit(body: Record<string, unknown>, json: Json): CommitRequest | Response {
  const { conversationId, uploadIds, clientId } = body;
  const threadRootId = optionalUuid(body.threadRootId);
  const replyToId = optionalUuid(body.replyToId);
  if (!isUuid(conversationId) || !isUuid(clientId) || threadRootId === undefined || replyToId === undefined) {
    return json(400, { error: ERR.invalidId });
  }
  if (!Array.isArray(uploadIds) || uploadIds.length < 1 || !uploadIds.every(isUuid)) return json(400, { error: ERR.invalidItems });
  if (uploadIds.length > MAX_ITEMS_PER_MESSAGE) return json(400, { error: ERR.tooMany });
  const ids = (uploadIds as string[]).map((u) => u.toLowerCase());
  if (new Set(ids).size !== ids.length) return json(400, { error: ERR.invalidItems });
  const caption = body.body;
  if (caption !== undefined && caption !== null && (typeof caption !== 'string' || caption.length > MAX_BODY_CHARS)) {
    return json(400, { error: ERR.invalidBody });
  }
  return { conversationId, ids, clientId, text: typeof caption === 'string' ? caption : null, threadRootId, replyToId };
}

/** The caller's pending rows for exactly these ids, in request order, or the refusal. */
async function ownRows(r: CommitRequest, userId: string, deps: HandlerDeps, json: Json): Promise<PendingRow[] | Response> {
  const pend = await deps.pending(userId, r.conversationId, r.ids);
  if (pend.kind === 'forbidden') return json(403, { error: ERR.notMember });
  if (pend.kind === 'expired') return json(410, { error: ERR.uploadExpired });
  const byId = new Map(pend.rows.map((row) => [row.upload_id.toLowerCase(), row]));
  const rows = r.ids.map((id) => byId.get(id));
  if (rows.some((row) => !row)) return json(403, { error: ERR.notYours });
  return rows as PendingRow[];
}

/**
 * Reads, checks, strips and stores one upload; the stored item, or the refusal. Photos are handled one at a time, so at
 * most one is in memory: ten 4 MB photos held together would press on the isolate's memory limit. A later item that
 * fails leaves earlier permanent copies with no message; their ledger rows stay uncommitted, so the sweep deletes them.
 */
async function storeOne(
  r: CommitRequest, userId: string, id: string, row: PendingRow, deps: HandlerDeps, json: Json,
): Promise<CommitItem | Response> {
  const full = await deps.readObject(pendingKey(r.conversationId, userId, id, false), Math.min(row.bytes, MAX_PHOTO_BYTES));
  if (full.kind === 'missing') return json(404, { error: ERR.notFound });
  if (full.kind === 'tooLarge') return json(413, { error: ERR.tooLarge });
  const thumb = await deps.readObject(pendingKey(r.conversationId, userId, id, true), Math.min(row.thumb_bytes, MAX_THUMB_BYTES));
  if (thumb.kind === 'missing') return json(404, { error: ERR.notFound });
  if (thumb.kind === 'tooLarge') return json(413, { error: ERR.tooLarge });
  const a = inspectAndStripJpeg(full.bytes);
  const t = inspectAndStripJpeg(thumb.bytes);
  if (!a.ok || !t.ok) return json(400, { error: ERR.badImage });
  await deps.writeObject(permanentKey(id, false), a.bytes);
  await deps.writeObject(permanentKey(id, true), t.bytes);
  return { id, width: a.width, height: a.height, bytes: a.bytes.length, thumb_bytes: t.bytes.length };
}

async function deletePending(r: CommitRequest, userId: string, deps: HandlerDeps): Promise<void> {
  for (const id of r.ids) {
    for (const thumb of [false, true]) {
      try {
        await deps.deleteObject(pendingKey(r.conversationId, userId, id, thumb));
      } catch (e) {
        console.error('chat-media pending delete failed', e instanceof Error ? e.message : 'unknown');
      }
    }
  }
}

export async function commit(body: Record<string, unknown>, userId: string, deps: HandlerDeps, json: Json): Promise<Response> {
  const r = parseCommit(body, json);
  if (r instanceof Response) return r;
  const rows = await ownRows(r, userId, deps, json);
  if (rows instanceof Response) return rows;

  const committed = rows.filter((row) => row.committed).length;
  if (committed === rows.length) return await replay(deps, r, userId, rows, json);
  if (committed > 0) return json(403, { error: ERR.notYours });

  const items: CommitItem[] = [];
  for (let i = 0; i < r.ids.length; i++) {
    const item = await storeOne(r, userId, r.ids[i], rows[i], deps, json);
    if (item instanceof Response) return item.status === 404 ? await afterMissing(deps, r, userId, item, json) : item;
    items.push(item);
  }
  const answer = await postAndAnswer(deps, r, userId, items, json);
  if (answer.status === 200) await deletePending(r, userId, deps);
  return answer;
}

/** Replay: the database returns the first row for this client id; nothing is read or written. */
async function replay(deps: HandlerDeps, r: CommitRequest, userId: string, rows: PendingRow[], json: Json): Promise<Response> {
  const items = rows.map((row, i) => ({ id: r.ids[i], width: 1, height: 1, bytes: row.bytes, thumb_bytes: row.thumb_bytes }));
  return await postAndAnswer(deps, r, userId, items, json);
}

/**
 * A pending copy is missing. The usual cause is a second request for the same send (a retry, a double tap) that
 * finished first: it posts the message, then deletes the pending copies. Ask the database again; if every upload is now
 * committed, answer as that send's replay rather than with a 404 for a message that was in fact sent.
 */
async function afterMissing(deps: HandlerDeps, r: CommitRequest, userId: string, missing: Response, json: Json): Promise<Response> {
  const again = await ownRows(r, userId, deps, json);
  if (again instanceof Response || !again.every((row) => row.committed)) return missing;
  return await replay(deps, r, userId, again, json);
}

/** Posts the message as the caller and answers with it, or with the database's refusal. */
async function postAndAnswer(deps: HandlerDeps, r: CommitRequest, userId: string, items: CommitItem[], json: Json): Promise<Response> {
  const res = await deps.commitMedia({
    userId, conversationId: r.conversationId, body: r.text, items, threadRootId: r.threadRootId, replyToId: r.replyToId, clientId: r.clientId,
  });
  return res.kind === 'ok' ? json(200, { message: res.message }) : refusal(res.kind, json);
}
