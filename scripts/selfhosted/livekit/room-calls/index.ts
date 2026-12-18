/**
 * P1882: the seven room calls of call-pass's engine.ts, sent from TEST's own functions container with the deployed
 * engine code. Started for one request by e2e/helpers/p1882-room-calls.ts (edge-runtime, loopback only), never deployed.
 *
 *   create   CreateRoom, ListRooms
 *   act      ListParticipants, MutePublishedTrack, UpdateParticipant, RemoveParticipant, DeleteRoom (and ListRooms, to see it gone)
 *
 * Answers { steps: [{ call, ok, ms, saw | error }] }. engine.ts treats "not found" as done for some calls, so each step also
 * says what it saw afterwards: an engine that ignored the call cannot pass. No key and no token is ever in the answer.
 */
// Deno code, in no tsconfig: engine.ts and token.ts are copied in beside it from the container's deployed call-pass.
import { httpBase, makeEngine } from './engine.ts';
import { mintAdminToken } from './token.ts';

const cfg = { url: Deno.env.get('P1882_URL') ?? '', apiKey: Deno.env.get('P1882_KEY') ?? '', apiSecret: Deno.env.get('P1882_SECRET') ?? '' };
const now = () => Math.floor(Date.now() / 1000);
const engine = makeEngine(cfg, now);
/** LiveKit Cloud's room list shows a new room about 3.5 s late, every time (measured 2026-12-18); our own server's at once. */
const LIST_LIMIT = 15_000;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Reads until `done(value)` or the limit, 5 s: the engine applies a removal or a mute a moment after it answers. */
async function settle(read, done, limit = 5_000) {
  const until = Date.now() + limit;
  for (;;) {
    const v = await read();
    if (done(v) || Date.now() > until) return v;
    await pause(250);
  }
}

/** The id of this person's camera track. engine.ts reports only screen shares by id, and the trial page shares none. */
async function cameraTrack(room, identity) {
  const res = await fetch(`${httpBase(cfg.url)}/twirp/livekit.RoomService/ListParticipants`, {
    method: 'POST', body: JSON.stringify({ room }), signal: AbortSignal.timeout(10_000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await mintAdminToken(cfg.apiKey, cfg.apiSecret, { roomAdmin: true, room }, now())}` },
  });
  const who = ((await res.json()).participants ?? []).find((p) => p.identity === identity);
  return (who?.tracks ?? []).find((t) => t.source === 'CAMERA' || t.source === 1)?.sid ?? null;
}

async function run(phase, room, a, b) {
  const steps = [];
  const step = async (call, work) => {
    const t = Date.now();
    try {
      const { ok, saw } = await work();
      steps.push({ call, ok, ms: Date.now() - t, saw });
    } catch (e) {
      steps.push({ call, ok: false, ms: Date.now() - t, error: `${e?.name} ${e?.status ?? ''} ${e?.code ?? ''}`.trim() });
    }
  };
  const people = async () => (await engine.listParticipants(room)) ?? [];
  if (phase === 'create') {
    await step('CreateRoom', async () => { await engine.createRoom(room, 4, 120); return { ok: true, saw: 'answered' }; });
    await step('ListRooms', async () => { const n = await settle(async () => (await engine.listRooms(room)).length, (x) => x === 1, LIST_LIMIT); return { ok: n === 1, saw: `${n} room(s) with this name` }; });
    return steps;
  }
  let first = [];
  await step('ListParticipants', async () => {
    first = await settle(people, (p) => p.length === 2 && p.every((x) => x.camera && x.session));
    return { ok: first.length === 2 && first.every((p) => p.camera && p.session), saw: `${first.length} people, cameras ${first.filter((p) => p.camera).length}, login sessions ${first.filter((p) => p.session).length}` };
  });
  await step('UpdateParticipant', async () => { await engine.stopShare(room, a); const n = (await people()).length; return { ok: n === 2, saw: `${n} people still in the call` }; });
  // call-pass mutes a screen share with this call; the trial page has none, so the same call mutes the camera track.
  await step('MutePublishedTrack', async () => {
    const track = await cameraTrack(room, b);
    if (!track) return { ok: false, saw: 'the second person has no camera track' };
    await engine.endShare(room, b, track);
    const after = await settle(async () => (await people()).find((p) => p.identity === b), (p) => !!p && !p.camera);
    return { ok: !!after && !after.camera, saw: after ? `still in the call, camera ${after.camera ? 'still on' : 'muted'}` : 'the person is gone' };
  });
  await step('RemoveParticipant', async () => {
    await engine.removeParticipant(room, a);
    const left = await settle(people, (p) => p.length === 1);
    return { ok: left.length === 1 && left[0].identity === b, saw: `${left.length} person left` };
  });
  // The removed page must see its own removal before the room goes, or both pages would report the room's end.
  await pause(3_000);
  await step('DeleteRoom', async () => {
    await engine.deleteRoom(room);
    const n = await settle(async () => (await engine.listRooms(room)).length, (x) => x === 0, LIST_LIMIT);
    return { ok: n === 0, saw: `${n} room(s) with this name` };
  });
  return steps;
}

Deno.serve(async (req) => {
  const { phase, room, a, b } = await req.json();
  return Response.json({ steps: await run(phase, room, a, b) });
});
