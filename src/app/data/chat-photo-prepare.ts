/**
 * P1813: turns a picked image into the two JPEGs the chat uploads (the photo, longest side 2048, and a 480 thumbnail).
 * Drawing through a canvas and encoding again drops every EXIF / GPS block, and `imageOrientation: 'from-image'`
 * bakes the camera's rotation into the pixels first. The bitmap and canvas calls are injectable (`PrepareDeps`) so the
 * sizing and the failure paths can be tested without a real image decoder.
 */
import {
  MAX_PHOTO_BYTES, MAX_THUMB_BYTES, PHOTO_LONG_SIDE, THUMB_LONG_SIDE, TOO_LARGE_MESSAGE, UNSUPPORTED_FORMAT_MESSAGE,
} from './chat-media-limits';
import { MediaError } from './chat-media-error';

export interface PreparedPhoto {
  photo: Blob;
  thumb: Blob;
  /** The size of the uploaded (resized) photo. */
  width: number;
  height: number;
}

export interface DecodedImage {
  width: number;
  height: number;
  /** Frees the decoded pixels. */
  close?: () => void;
}

export interface PrepareDeps {
  decode: (file: File) => Promise<DecodedImage>;
  /** Draws the image scaled to width x height and encodes a JPEG; null when the browser could not encode. */
  encode: (image: DecodedImage, width: number, height: number, quality: number) => Promise<Blob | null>;
}

/** Scales (never up) so the longest side is at most `max`. */
export function fitLongSide(width: number, height: number, max: number): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= max) return { width, height };
  const scale = max / long;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const defaultDeps: PrepareDeps = {
  decode: (file) => createImageBitmap(file, { imageOrientation: 'from-image' }),
  encode: async (image, width, height, quality) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff'; // a PNG's transparent pixels would turn black in a JPEG
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(image as unknown as CanvasImageSource, 0, 0, width, height);
    return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  },
};

/** Encodes at each quality in turn until the result fits `maxBytes`; null when none does. */
async function encodeUnder(
  deps: PrepareDeps, image: DecodedImage, size: { width: number; height: number }, qualities: number[], maxBytes: number,
): Promise<Blob | null> {
  for (const q of qualities) {
    const blob = await deps.encode(image, size.width, size.height, q);
    if (blob && blob.size <= maxBytes) return blob;
  }
  return null;
}

export async function preparePhoto(file: File, deps: PrepareDeps = defaultDeps): Promise<PreparedPhoto> {
  let image: DecodedImage;
  try {
    image = await deps.decode(file);
  } catch {
    throw new MediaError('unsupported_format', null, UNSUPPORTED_FORMAT_MESSAGE);
  }
  try {
    const full = fitLongSide(image.width, image.height, PHOTO_LONG_SIDE);
    const small = fitLongSide(image.width, image.height, THUMB_LONG_SIDE);
    const photo = await encodeUnder(deps, image, full, [0.85, 0.75, 0.65], MAX_PHOTO_BYTES);
    const thumb = await encodeUnder(deps, image, small, [0.8, 0.6, 0.45], MAX_THUMB_BYTES);
    if (!photo || !thumb) throw new MediaError('too_large', null, TOO_LARGE_MESSAGE);
    return { photo, thumb, width: full.width, height: full.height };
  } finally {
    image.close?.();
  }
}
