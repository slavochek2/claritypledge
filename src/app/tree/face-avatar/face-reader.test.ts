import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraError, openCamera } from './face-reader';

function stubGetUserMedia(errName: string) {
  const getUserMedia = vi.fn().mockRejectedValue(new DOMException('boom', errName));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
}

/** The CameraError openCamera rejects with; the test fails if openCamera resolves. */
async function rejectionFor(errName: string): Promise<CameraError> {
  stubGetUserMedia(errName);
  const err = await openCamera().then(
    () => { throw new Error('openCamera resolved but should have rejected'); },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CameraError);
  return err as CameraError;
}

describe('openCamera error mapping', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'none'],
    ['OverconstrainedError', 'none'],
    ['NotReadableError', 'busy'],
    ['AbortError', 'busy'],
  ])('%s maps to %s', async (name, kind) => {
    expect((await rejectionFor(name)).kind).toBe(kind);
  });

  it('a page without mediaDevices is insecure', async () => {
    vi.stubGlobal('navigator', {});
    const err = await openCamera().then(
      () => { throw new Error('openCamera resolved but should have rejected'); },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(CameraError);
    expect((err as CameraError).kind).toBe('insecure');
  });

  it('busy keeps the error name and message for display', async () => {
    const err = await rejectionFor('NotReadableError');
    expect(err.message).toContain('NotReadableError');
    expect(err.message).toContain('boom');
  });
});
