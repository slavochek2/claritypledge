/**
 * P1813: pure JPEG inspection and metadata stripping, no dependencies.
 *
 * Walks the marker structure from SOI and rebuilds the file without ANY APPn segment (APP0 too: a JFXX
 * extension in APP0 can carry an embedded thumbnail with its own metadata; EXIF, XMP, ICC, Photoshop IRB
 * in APP1..APP15) and without COM. Kept: DQT, DHT, DRI, SOFn, SOS with its entropy-coded data, restart
 * markers, EOI. Decoders do not need APP0: the client always encodes YCbCr through a canvas.
 * Anything after the EOI (trailing bytes, appended payloads) is dropped, and segments between scans of a
 * progressive file are filtered by the same rule, so metadata cannot hide after the first scan or after
 * the end of the image.
 */

export type JpegResult =
  | { ok: true; width: number; height: number; bytes: Uint8Array }
  | { ok: false; reason: 'not_jpeg' | 'corrupt' };

const CORRUPT: JpegResult = { ok: false, reason: 'corrupt' };

const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;
/** APP0..APP15 and COM: everything that can carry metadata. */
const isMetadata = (m: number) => (m >= 0xe0 && m <= 0xef) || m === 0xfe;
/** TEM and RST0..RST7 stand alone: no length field. */
const isStandalone = (m: number) => m === 0x01 || (m >= 0xd0 && m <= 0xd7);

interface Walk {
  bytes: Uint8Array;
  i: number;
  parts: Uint8Array[];
  width: number;
  height: number;
  sawSof: boolean;
  sawSos: boolean;
}

/** Reads the marker at w.i (skipping fill bytes); null when the stream is not at a valid marker. */
function readMarker(w: Walk): number | null {
  const { bytes } = w;
  if (bytes[w.i] !== 0xff) return null;
  while (w.i < bytes.length && bytes[w.i] === 0xff) w.i++;
  if (w.i >= bytes.length) return null;
  const m = bytes[w.i++];
  return m === 0x00 || m === 0xd8 ? null : m;
}

/** The index just past the entropy-coded data that starts at `from`: the next marker that is not stuffing, RSTn or fill. */
function entropyEnd(bytes: Uint8Array, from: number): number {
  let i = from;
  while (i < bytes.length) {
    if (bytes[i] === 0xff && i + 1 < bytes.length) {
      const next = bytes[i + 1];
      if (next === 0xff) { i += 1; continue; }
      if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { i += 2; continue; }
      return i;
    }
    i++;
  }
  return i;
}

/** Records the first frame header's dimensions; false when they are unusable. */
function readFrame(w: Walk, len: number): boolean {
  if (len < 8) return false;
  if (w.sawSof) return true;
  w.height = (w.bytes[w.i + 3] << 8) | w.bytes[w.i + 4];
  w.width = (w.bytes[w.i + 5] << 8) | w.bytes[w.i + 6];
  w.sawSof = true;
  return w.width !== 0 && w.height !== 0;
}

/** Handles one length-carrying segment at w.i (just past its marker); false when the file is corrupt. */
function takeSegment(w: Walk, m: number): boolean {
  const { bytes } = w;
  if (w.i + 2 > bytes.length) return false;
  const len = (bytes[w.i] << 8) | bytes[w.i + 1];
  if (len < 2 || w.i + len > bytes.length) return false;
  const start = w.i - 2;
  const end = w.i + len;
  if (isMetadata(m)) { w.i = end; return true; }
  if (isSof(m) && !readFrame(w, len)) return false;
  w.parts.push(bytes.subarray(start, end));
  w.i = end;
  if (m !== 0xda) return true;
  // SOS: its entropy-coded data follows directly.
  if (!w.sawSof) return false;
  w.sawSos = true;
  const dataEnd = entropyEnd(bytes, w.i);
  w.parts.push(bytes.subarray(w.i, dataEnd));
  w.i = dataEnd;
  return true;
}

export function inspectAndStripJpeg(bytes: Uint8Array): JpegResult {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return { ok: false, reason: 'not_jpeg' };
  const w: Walk = { bytes, i: 2, parts: [bytes.subarray(0, 2)], width: 0, height: 0, sawSof: false, sawSos: false };

  while (w.i < bytes.length) {
    const m = readMarker(w);
    if (m === null) return CORRUPT;
    if (m === 0xd9) {
      // EOI: the image ends here; whatever follows is not part of it.
      if (!w.sawSof || !w.sawSos) return CORRUPT;
      w.parts.push(Uint8Array.of(0xff, 0xd9));
      return { ok: true, width: w.width, height: w.height, bytes: concat(w.parts) };
    }
    if (isStandalone(m)) { w.parts.push(Uint8Array.of(0xff, m)); continue; }
    if (!takeSegment(w, m)) return CORRUPT;
  }
  return CORRUPT; // no EOI
}

function concat(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
