/** P1813: preparePhoto with injected decode/encode, so sizing and failure paths run without a real image decoder. */
import { describe, expect, it, vi } from 'vitest';
import { MediaError, fitLongSide, preparePhoto, type DecodedImage, type PrepareDeps } from '@/app/data/chat-media-service';

const file = new File(['x'], 'p.jpg', { type: 'image/jpeg' });

function deps(image: DecodedImage, sizeFor: (w: number, q: number) => number): PrepareDeps & { encode: ReturnType<typeof vi.fn> } {
  return {
    decode: vi.fn(async () => image),
    encode: vi.fn(async (_i: DecodedImage, w: number, _h: number, q: number) => new Blob([new Uint8Array(sizeFor(w, q))])),
  };
}

describe('P1813 preparePhoto', () => {
  it('scales the longest side to 2048 and the thumbnail to 480, keeping the shape', async () => {
    const close = vi.fn();
    const d = deps({ width: 4096, height: 3072, close }, () => 1000);
    const out = await preparePhoto(file, d);
    expect(out).toMatchObject({ width: 2048, height: 1536 });
    expect(d.encode.mock.calls[0]!.slice(1, 4)).toEqual([2048, 1536, 0.85]);
    expect(d.encode.mock.calls[1]!.slice(1, 4)).toEqual([480, 360, 0.8]);
    expect(close).toHaveBeenCalled();
  });

  it('never upscales a small photo', async () => {
    const out = await preparePhoto(file, deps({ width: 300, height: 200 }, () => 100));
    expect(out).toMatchObject({ width: 300, height: 200 });
    expect(fitLongSide(300, 200, 480)).toEqual({ width: 300, height: 200 });
  });

  it('retries at a lower quality when the photo is over 4 MB', async () => {
    const d = deps({ width: 3000, height: 2000 }, (w, q) => (w > 480 && q > 0.8 ? 5 * 1024 * 1024 : 1000));
    await preparePhoto(file, d);
    const qualities = d.encode.mock.calls.filter((c) => c[1] === 2048).map((c) => c[3]);
    expect(qualities).toEqual([0.85, 0.75]);
  });

  it('fails as too_large when no quality fits', async () => {
    const err = await preparePhoto(file, deps({ width: 3000, height: 2000 }, () => 9 * 1024 * 1024)).catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.reason).toBe('too_large');
  });

  it('an undecodable file is unsupported_format with the verbatim message', async () => {
    const d: PrepareDeps = { decode: vi.fn().mockRejectedValue(new Error('bad')), encode: vi.fn() };
    const err = await preparePhoto(file, d).catch((e) => e);
    expect(err).toMatchObject({ reason: 'unsupported_format', message: "This photo's format isn't supported on this device. Try a JPEG or PNG." });
    expect(d.encode).not.toHaveBeenCalled();
  });
});
