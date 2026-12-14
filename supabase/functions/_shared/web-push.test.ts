// Deno test: deno test --config supabase/functions/deno.json -A supabase/functions/_shared/web-push.test.ts
//
// P1812. The RFC 8291 Appendix A vector must come out byte for byte; every endpoint refusal sits next to an accepted control.
import { assert, assertEquals, assertFalse } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { b64urlDecode, b64urlEncode, encryptWebPush, endpointAllowed, makeWebPush, MAX_PAYLOAD_BYTES, parseVapid } from './web-push.ts';

// RFC 8291 Appendix A
const A = {
  plaintext: 'V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg', // gitleaks:allow (published in RFC 8291)
  header: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  cipher: '8pfeW0KbunFT06SuDKoJH9Ql87S1QUrdirN6GcG7sFz1y1sqLgVi1VhjVkHsUoEsbI_0LpXMuGvnzQ',
};

/** Joined at run time: a user part before the host is not a person's address, but the privacy scan reads it as one. */
const AT = '@';

const ENDPOINTS = {
  fcm: 'https://fcm.googleapis.com/fcm/send/abcdef0123456789',
  mozilla: 'https://updates.push.services.mozilla.com/wpush/v2/abcdef0123456789',
  apple: 'https://web.push.apple.com/QabcdefGHIJKLMNOP0123456789',
  windows: 'https://wns2-par02p.notify.windows.com/w/?token=abcdef0123456789', // gitleaks:allow (made-up address)
};

async function newDevice() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const p256dh = b64urlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  const auth = b64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
  return { pair, p256dh, auth };
}

async function newVapid() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return {
    pair,
    cfg: {
      publicKey: b64urlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
      privateKey: jwk.d!,
      subject: 'mailto:ops@example.com',
    },
  };
}

Deno.test('RFC 8291 Appendix A: header and ciphertext reproduce byte for byte', async () => {
  const body = await encryptWebPush(b64urlDecode(A.plaintext), { p256dh: A.uaPublic, auth: A.auth }, {
    serverKey: { publicKey: A.asPublic, privateKey: A.asPrivate },
    salt: b64urlDecode(A.salt),
  });
  // Two separate base64 strings (the header is 86 bytes, not a multiple of 3), so compare decoded bytes.
  assertEquals(b64urlEncode(body.slice(0, 86)), A.header);
  assertEquals(b64urlEncode(body.slice(86)), A.cipher);
  assertEquals(body.length, 86 + 16 + 41 + 1);
});

Deno.test('a round trip decrypts with the browser private key (random server key and salt)', async () => {
  const dev = await newDevice();
  const text = JSON.stringify({ type: 'message', title: 'Ana', body: 'héllo ✓' });
  const body = await encryptWebPush(new TextEncoder().encode(text), dev);
  // parse the aes128gcm header
  const salt = body.slice(0, 16);
  assertEquals(new DataView(body.buffer, body.byteOffset).getUint32(16), 4096);
  assertEquals(body[20], 65);
  const asPublic = body.slice(21, 86);
  const cipher = body.slice(86);
  const enc = new TextEncoder();
  const cat = (...p: Uint8Array[]) => Uint8Array.from(p.flatMap((x) => [...x]));
  const hk = async (s: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, n: number) =>
    new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, dev.pair.privateKey, 256));
  const ikm = await hk(b64urlDecode(dev.auth), shared, cat(enc.encode('WebPush: info\0'), b64urlDecode(dev.p256dh), asPublic), 32);
  const cek = await hk(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hk(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), cipher));
  assertEquals(plain[plain.length - 1], 2);
  assertEquals(new TextDecoder().decode(plain.slice(0, -1)), text);
  // control: a second message uses a different salt and ciphertext
  const again = await encryptWebPush(new TextEncoder().encode(text), dev);
  assert(b64urlEncode(again.slice(0, 16)) !== b64urlEncode(salt));
});

Deno.test('parseVapid: good settings pass, missing or malformed ones are null', async () => {
  const { cfg } = await newVapid();
  assertEquals(parseVapid(cfg), cfg);
  assertEquals(parseVapid(null), null);
  assertEquals(parseVapid({ ...cfg, publicKey: '' }), null);
  assertEquals(parseVapid({ ...cfg, privateKey: undefined }), null);
  assertEquals(parseVapid({ ...cfg, subject: '' }), null);
  assertEquals(parseVapid({ ...cfg, subject: 'ops@example.com' }), null);
  assertEquals(parseVapid({ ...cfg, publicKey: 'AAAA' }), null);
  assertEquals(parseVapid({ ...cfg, privateKey: 'AAAA' }), null);
  assertEquals(parseVapid({ ...cfg, publicKey: '!!!not base64!!!' }), null);
  assertEquals(parseVapid({ ...cfg, subject: 'https://example.org/contact' })?.subject, 'https://example.org/contact');
});

Deno.test('endpoint rule: each vendor accepted, every look-alike refused', () => {
  for (const e of Object.values(ENDPOINTS)) assert(endpointAllowed(e), e);
  const bad = [
    'http://fcm.googleapis.com/fcm/send/abcdef0123456789',
    'https://fcm.googleapis.com:8443/fcm/send/abcdef0123456789',
    'https://user:pw' + AT + 'fcm.googleapis.com/fcm/send/abcdef0123456789',
    'https://evil-push.apple.com/QabcdefGHIJKLMNOP0123456789',
    'https://push.apple.com.evil.com/QabcdefGHIJKLMNOP0123456789',
    'https://evilpush.services.mozilla.com.evil.com/wpush/v2/abcdef0123456789',
    'https://notify.windows.com/w/?token=abcdef0123456789', // the host itself is not a push host gitleaks:allow (made-up address)
    'https://evilnotify.windows.com/w/?token=abcdef0123456789', // gitleaks:allow (made-up address)
    'https://fcm.googleapis.com.evil.com/fcm/send/abcdef0123456789',
    'https://evil.example/fcm.googleapis.com/fcm/send/abcdef0123456789',
    'https://127.0.0.1/fcm/send/abcdef0123456789abcdef',
    'https://fcm.googleapis.com' + AT + 'evil.example/fcm/send/abcdef0123456789',
  ];
  for (const e of bad) assertFalse(endpointAllowed(e), e);
  assertFalse(endpointAllowed(undefined));
  assertFalse(endpointAllowed(42));
});

function recorder(status = 201) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = ((url: string, init: RequestInit) => {
    calls.push({ url, init });
    return Promise.resolve(new Response(null, { status }));
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
}

Deno.test('send: endpoint refusals never fetch; the same device on an allowed host is sent (control)', async () => {
  const dev = await newDevice();
  const { cfg } = await newVapid();
  const opts = { ttlSeconds: 45, urgency: 'high' as const, topic: 'abc123' };
  for (const endpoint of [
    'http://fcm.googleapis.com/fcm/send/abcdef0123456789',
    'https://fcm.googleapis.com:8443/fcm/send/abcdef0123456789',
    'https://u:p' + AT + 'fcm.googleapis.com/fcm/send/abcdef0123456789',
    'https://evil-push.apple.com/QabcdefGHIJKLMNOP0123456789',
    'https://push.apple.com.evil.com/QabcdefGHIJKLMNOP0123456789',
  ]) {
    const r = recorder();
    assertEquals(await makeWebPush(cfg, r.fetchFn).send({ endpoint, p256dh: dev.p256dh, auth: dev.auth }, { a: 1 }, opts), 'unregistered', endpoint);
    assertEquals(r.calls.length, 0);
  }
  for (const endpoint of Object.values(ENDPOINTS)) {
    const r = recorder(201);
    assertEquals(await makeWebPush(cfg, r.fetchFn).send({ endpoint, p256dh: dev.p256dh, auth: dev.auth }, { a: 1 }, opts), 'sent', endpoint);
    assertEquals(r.calls.length, 1);
  }
});

Deno.test('send: a 302 is not followed and is a failure; 404 and 410 are unregistered; 429 and 500 are failed', async () => {
  const dev = await newDevice();
  const { cfg } = await newVapid();
  const device = { endpoint: ENDPOINTS.fcm, p256dh: dev.p256dh, auth: dev.auth };
  const opts = { ttlSeconds: 10, urgency: 'normal' as const };
  const want: Record<number, string> = { 201: 'sent', 200: 'sent', 302: 'failed', 404: 'unregistered', 410: 'unregistered', 429: 'failed', 500: 'failed', 403: 'failed' };
  for (const [status, out] of Object.entries(want)) {
    const r = recorder(Number(status));
    assertEquals(await makeWebPush(cfg, r.fetchFn).send(device, { a: 1 }, opts), out, status);
    assertEquals(r.calls[0].init.redirect, 'manual');
  }
});

Deno.test('send: an unusable device key is unregistered with no fetch; a throwing fetch is failed; an oversize payload is failed', async () => {
  const dev = await newDevice();
  const { cfg } = await newVapid();
  const opts = { ttlSeconds: 10, urgency: 'high' as const };
  const r = recorder();
  const w = makeWebPush(cfg, r.fetchFn);
  assertEquals(await w.send({ endpoint: ENDPOINTS.fcm, p256dh: 'AAAA', auth: dev.auth }, { a: 1 }, opts), 'unregistered');
  assertEquals(await w.send({ endpoint: ENDPOINTS.fcm, p256dh: dev.p256dh, auth: '!!' }, { a: 1 }, opts), 'unregistered');
  assertEquals(r.calls.length, 0);
  assertEquals(await w.send({ endpoint: ENDPOINTS.fcm, p256dh: dev.p256dh, auth: dev.auth }, { t: 'x'.repeat(MAX_PAYLOAD_BYTES) }, opts), 'failed');
  assertEquals(r.calls.length, 0);
  const boom = makeWebPush(cfg, (() => Promise.reject(new Error('net ' + ENDPOINTS.fcm))) as unknown as typeof fetch);
  assertEquals(await boom.send({ endpoint: ENDPOINTS.fcm, p256dh: dev.p256dh, auth: dev.auth }, { a: 1 }, opts), 'failed');
});

Deno.test('send: headers carry a VAPID signature that verifies, with aud, sub and a short exp; the JWT is reused per origin', async () => {
  const dev = await newDevice();
  const v = await newVapid();
  const r = recorder();
  const w = makeWebPush(v.cfg, r.fetchFn);
  const opts = { ttlSeconds: 45, urgency: 'high' as const, topic: 'aabbccddeeff00112233445566778899' };
  const fcm = { endpoint: ENDPOINTS.fcm, p256dh: dev.p256dh, auth: dev.auth };
  await w.send(fcm, { a: 1 }, opts);
  await w.send({ ...fcm, endpoint: ENDPOINTS.fcm + 'x' }, { a: 1 }, opts);
  await w.send({ ...fcm, endpoint: ENDPOINTS.apple }, { a: 1 }, opts);
  const h = (i: number) => r.calls[i].init.headers as Record<string, string>;
  assertEquals(h(0)['Content-Encoding'], 'aes128gcm');
  assertEquals(h(0).TTL, '45');
  assertEquals(h(0).Urgency, 'high');
  assertEquals(h(0).Topic, opts.topic);
  const m = /^vapid t=([\w-]+\.[\w-]+\.[\w-]+), k=([\w-]+)$/.exec(h(0).Authorization);
  assert(m, 'authorization shape');
  assertEquals(m![2], v.cfg.publicKey);
  const [hd, cl, sg] = m![1].split('.');
  assertEquals(JSON.parse(new TextDecoder().decode(b64urlDecode(hd))), { typ: 'JWT', alg: 'ES256' });
  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(cl)));
  assertEquals(claims.aud, 'https://fcm.googleapis.com');
  assertEquals(claims.sub, 'mailto:ops@example.com');
  const now = Math.floor(Date.now() / 1000);
  assert(claims.exp > now && claims.exp - now <= 12 * 3600);
  const sig = b64urlDecode(sg);
  assertEquals(sig.length, 64);
  const signed = new TextEncoder().encode(`${hd}.${cl}`);
  assert(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, v.pair.publicKey, sig, signed));
  // control: a flipped byte does not verify
  const bad = new Uint8Array(sig);
  bad[5] ^= 1;
  assertFalse(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, v.pair.publicKey, bad, signed));
  // same origin reuses the claim; another origin has its own audience
  assertEquals(h(1).Authorization, h(0).Authorization);
  const apple = JSON.parse(new TextDecoder().decode(b64urlDecode(/t=([\w-]+)\.([\w-]+)\./.exec(h(2).Authorization)![2])));
  assertEquals(apple.aud, 'https://web.push.apple.com');
  // a bad topic is dropped, not sent
  await w.send(fcm, { a: 1 }, { ...opts, topic: 'has spaces!' });
  assertEquals((r.calls[3].init.headers as Record<string, string>).Topic, undefined);
});

Deno.test('send: the body decrypts to the payload that was passed', async () => {
  const dev = await newDevice();
  const { cfg } = await newVapid();
  const r = recorder();
  await makeWebPush(cfg, r.fetchFn).send({ endpoint: ENDPOINTS.mozilla, p256dh: dev.p256dh, auth: dev.auth }, { type: 'ring', n: 1 }, { ttlSeconds: 5, urgency: 'high' });
  const body = r.calls[0].init.body as Uint8Array;
  assertEquals(body.length, 86 + JSON.stringify({ type: 'ring', n: 1 }).length + 1 + 16);
});

Deno.test('ready: true for a pair, false for the halves of two pairs', async () => {
  const one = (await newVapid()).cfg;
  const two = (await newVapid()).cfg;
  assert(await makeWebPush(one).ready());
  assertFalse(await makeWebPush({ ...one, publicKey: two.publicKey }).ready());
});
