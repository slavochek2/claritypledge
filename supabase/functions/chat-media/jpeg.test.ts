// Deno test: deno test --config supabase/functions/deno.json supabase/functions/chat-media/
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { inspectAndStripJpeg } from './jpeg.ts';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const seg = (marker: number, payload: number[]) => {
  const len = payload.length + 2;
  return [0xff, marker, len >> 8, len & 0xff, ...payload];
};
const sof = (w: number, h: number) =>
  seg(0xc0, [8, h >> 8, h & 0xff, w >> 8, w & 0xff, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0]);
const APP0 = seg(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const DQT = seg(0xdb, [0, ...new Array(64).fill(1)]);
const DHT = seg(0xc4, [0, 1, ...new Array(15).fill(0), 0]);
const SOS = seg(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]);
const ENTROPY = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd0, 0x78];
const EOI = [0xff, 0xd9];

const EXIF_GPS = seg(0xe1, [...ascii('Exif'), 0, 0, ...ascii('II*GPS 52.5200N 13.4050E')]);
const XMP = seg(0xe1, [...ascii('http://ns.adobe.com/xap/1.0/'), 0, ...ascii('<x:xmpmeta>secret</x:xmpmeta>')]);
const IRB = seg(0xed, [...ascii('Photoshop 3.0'), 0, ...ascii('8BIM')]);
const COM = seg(0xfe, ascii('shot at home'));

const build = (...parts: number[][]) => Uint8Array.from([0xff, 0xd8, ...parts.flat()]);
const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const clean = () => build(APP0, DQT, sof(3, 2), DHT, SOS, ENTROPY, EOI);
/** What the server stores: every APPn is gone, APP0 included. */
const stripped = () => build(DQT, sof(3, 2), DHT, SOS, ENTROPY, EOI);

Deno.test('a plain baseline JPEG keeps its image data and dimensions; APP0 is dropped', () => {
  const r = inspectAndStripJpeg(clean());
  assert(r.ok);
  assertEquals([r.width, r.height], [3, 2]);
  assertEquals(r.bytes, stripped());
});

Deno.test('EXIF with GPS, XMP, APP13 and COM are removed; everything else survives', () => {
  const dirty = build(APP0, EXIF_GPS, DQT, XMP, sof(3, 2), IRB, COM, DHT, SOS, ENTROPY, EOI);
  assert(text(dirty).includes('Exif') && text(dirty).includes('GPS'));
  const r = inspectAndStripJpeg(dirty);
  assert(r.ok);
  const t = text(r.bytes);
  for (const needle of ['Exif', 'GPS', 'xmpmeta', 'Photoshop', 'shot at home']) assert(!t.includes(needle), needle);
  assertEquals(r.bytes, stripped());
  assertEquals([r.bytes[0], r.bytes[1]], [0xff, 0xd8]);
  assertEquals([r.bytes.at(-2), r.bytes.at(-1)], [0xff, 0xd9]);
});

Deno.test('EXIF placed late (after SOF and DHT, and between scans) is still stripped', () => {
  const r = inspectAndStripJpeg(build(APP0, DQT, sof(3, 2), DHT, EXIF_GPS, SOS, ENTROPY, EXIF_GPS, SOS, ENTROPY, EOI));
  assert(r.ok);
  assert(!text(r.bytes).includes('GPS'));
});

Deno.test('bytes after EOI (an appended payload) are dropped', () => {
  const r = inspectAndStripJpeg(Uint8Array.from([...clean(), ...EXIF_GPS, ...ascii('GPS tail')]));
  assert(r.ok);
  assertEquals(r.bytes, stripped());
});

Deno.test('fill bytes before a marker are tolerated', () => {
  const r = inspectAndStripJpeg(build([0xff, 0xff], APP0, [0xff, 0xff, 0xff], DQT, sof(3, 2), DHT, SOS, ENTROPY, EOI));
  assert(r.ok);
  assertEquals([r.width, r.height], [3, 2]);
});

Deno.test('non-JPEG input is rejected as not_jpeg', () => {
  for (const b of [new Uint8Array(0), Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a), new TextEncoder().encode('GIF89a....')]) {
    assertEquals(inspectAndStripJpeg(b), { ok: false, reason: 'not_jpeg' });
  }
});

Deno.test('truncated or malformed JPEGs are rejected as corrupt', () => {
  const full = clean();
  assertEquals(inspectAndStripJpeg(full.subarray(0, full.length - 2)), { ok: false, reason: 'corrupt' }); // no EOI
  assertEquals(inspectAndStripJpeg(full.subarray(0, 40)), { ok: false, reason: 'corrupt' }); // length runs past the end
  assertEquals(inspectAndStripJpeg(build(APP0, DQT, DHT, SOS, ENTROPY, EOI)), { ok: false, reason: 'corrupt' }); // no SOF
  assertEquals(inspectAndStripJpeg(build(APP0, DQT, sof(3, 2), DHT, EOI)), { ok: false, reason: 'corrupt' }); // no SOS
  assertEquals(inspectAndStripJpeg(build(APP0, DQT, sof(0, 2), DHT, SOS, ENTROPY, EOI)), { ok: false, reason: 'corrupt' }); // zero width
  assertEquals(inspectAndStripJpeg(build(APP0, [0x00, 0x01])), { ok: false, reason: 'corrupt' }); // not a marker
});

Deno.test('a JFXX APP0 carrying an embedded thumbnail with GPS is removed', () => {
  const jfxx = seg(0xe0, [...ascii('JFXX'), 0, 0x10, 0xff, 0xd8, 0xff, 0xe1, 0, 8, ...ascii('GPS!xy'), 0xff, 0xd9]);
  const r = inspectAndStripJpeg(build(APP0, jfxx, DQT, sof(3, 2), DHT, SOS, ENTROPY, EOI));
  assert(r.ok);
  assert(!text(r.bytes).includes('GPS') && !text(r.bytes).includes('JFXX'));
  assertEquals(r.bytes, stripped());
});
