/**
 * P1908: where a live piece was recorded. The recorder notes the call's room with every block of sound, a piece says a place
 * only when all of it came from one, and an older server that does not know the field still gets the rest.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callPlace, PlaceTrack, setCallPlace } from '@/lib/audio/call-place-signal';
import { pieceFields, postLiveSlice, resetLivePieceServerForTests, type LivePiece } from '@/app/data/transcribe-live-piece';
import { SliceRefusedError } from '@/app/data/transcribe-slice-destination';

const RED = 'aaaaaaaa-0000-4000-8000-000000000001';
const MAIN = 'aaaaaaaa-0000-4000-8000-0000000000ff';

/** Ten samples a block, each with the place it arrived in. */
function heard(...places: (string | null)[]) {
  const t = new PlaceTrack();
  places.forEach((p, i) => t.note(i * 10, p));
  return { of: (count: number) => t.of(count, places.length * 10), t };
}

describe('the place of a piece', () => {
  it('is the room, when all of it was recorded there', () => {
    expect(heard(RED, RED, RED).of(30)).toBe(RED);
  });

  it('is not said for a piece that spans a move, by even one sample', () => {
    const h = heard(MAIN, MAIN, RED, RED);
    expect(h.of(21)).toBeNull();
    expect(h.of(20)).toBe(RED);
  });

  it('is not said for sound recorded on the way', () => {
    expect(heard(MAIN, null, RED).of(20)).toBeNull();
    expect(heard(MAIN, null).of(5)).toBeNull();
  });

  it('is not said when a room is left and entered again within the piece', () => {
    expect(heard(RED, MAIN, RED).of(30)).toBeNull();
  });

  it('keeps knowing a place it has been in for a long time', () => {
    const h = heard(MAIN, RED, RED, RED);
    expect(h.of(10)).toBe(RED);
    h.t.note(40, RED);
    expect(h.t.of(20, 50)).toBe(RED);
  });

  it('the signal holds one place at a time', () => {
    setCallPlace(RED);
    expect(callPlace()).toBe(RED);
    setCallPlace(null);
    expect(callPlace()).toBeNull();
  });
});

describe('sending it', () => {
  const piece = (place?: string | null): LivePiece => ({ runId: 'r', endMs: 13_000, last: false, closing: false, cutAt: Date.now(), place });
  const unknownField = () => new SliceRefusedError('Unrecognised field in request body', 400, null);

  beforeEach(() => resetLivePieceServerForTests());

  it('says the place only when there is one', () => {
    expect(pieceFields(piece(RED))).toMatchObject({ runId: 'r', place: RED });
    expect(pieceFields(piece(null))).not.toHaveProperty('place');
  });

  it('a server that does not know the place still gets the run fields', async () => {
    const post = vi.fn().mockRejectedValueOnce(unknownField()).mockResolvedValue('ok');
    expect(await postLiveSlice(post, { a: 1 }, piece(RED))).toBe('ok');
    expect(post.mock.calls[1][0]).toMatchObject({ a: 1, runId: 'r' });
    expect(post.mock.calls[1][0]).not.toHaveProperty('place');
    await postLiveSlice(post, { a: 1 }, piece(RED)); // and it is not asked again
    expect(post).toHaveBeenCalledTimes(3);
    expect(post.mock.calls[2][0]).toHaveProperty('runId', 'r');
  });

  it('a server that knows neither gets the plain slice', async () => {
    const post = vi.fn().mockRejectedValueOnce(unknownField()).mockRejectedValueOnce(unknownField()).mockResolvedValue('ok');
    expect(await postLiveSlice(post, { a: 1 }, piece(RED))).toBe('ok');
    expect(post.mock.calls[2][0]).toEqual({ a: 1 });
  });
});
