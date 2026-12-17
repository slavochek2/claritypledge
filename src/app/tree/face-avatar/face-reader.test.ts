import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraError, openCamera } from './face-reader';

function stubGetUserMedia(errName: string) {
  const getUserMedia = vi.fn().mockRejectedValue(new DOMException('boom', errName));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
}

async function kindFor(errName: string): Promise<string | undefined> {
  stubGetUserMedia(errName);
  try {
    await openCamera();
  } catch (err) {
    expect(err).toBeInstanceOf(CameraError);
    return (err as CameraError).kind;
  }
  return undefined;
}

describe('openCamera error mapping', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('NotAllowedError is denied', async () => {
    expect(await kindFor('NotAllowedError')).toBe('denied');
  });
  it('NotFoundError is none', async () => {
    expect(await kindFor('NotFoundError')).toBe('none');
  });
  it('NotReadableError is busy and keeps the name and message', async () => {
    expect(await kindFor('NotReadableError')).toBe('busy');
    try {
      await openCamera();
    } catch (err) {
      expect((err as CameraError).message).toContain('NotReadableError');
      expect((err as CameraError).message).toContain('boom');
    }
  });
});
