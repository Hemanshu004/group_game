/**
 * Minimal Web Push sender with Web Crypto only (no libraries):
 *  - payload encryption: RFC 8291 (aes128gcm content encoding, RFC 8188)
 *  - VAPID authentication: RFC 8292 (ES256 JWT)
 * Works in Deno (Supabase Edge Functions) and Node 20+ (tests).
 */

export interface PushSubscriptionKeys {
  endpoint: string;
  p256dh: string; // browser's public key, base64url (65 bytes, uncompressed P-256)
  auth: string; // browser's auth secret, base64url (16 bytes)
}

export interface Vapid {
  publicKey: string; // base64url, 65 bytes uncompressed P-256 point
  privateKey: string; // base64url, 32 bytes (the "d" value)
  subject: string; // "mailto:..." or "https://..."
}

const enc = new TextEncoder();

export function b64u(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function unb64u(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data as BufferSource));
}

/** HKDF-SHA256 with a single output block (≤ 32 bytes), as RFC 8291 uses it. */
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const prk = await hmac(salt, ikm);
  return (await hmac(prk, concat(info, new Uint8Array([1])))).slice(0, len);
}

/** P-256 private key (d) + public point → CryptoKey via JWK. */
function privateJwk(d: Uint8Array, pub: Uint8Array): JsonWebKey {
  return { kty: "EC", crv: "P-256", d: b64u(d), x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), ext: true };
}

/**
 * Encrypt a push message for one browser (RFC 8291). `salt` and `sender` are only
 * passed by tests (to check against the RFC's example); normally they are random.
 */
export async function encryptPayload(
  payload: Uint8Array,
  uaPublicB64: string,
  authB64: string,
  test?: { salt: Uint8Array; senderPrivate: Uint8Array; senderPublic: Uint8Array },
): Promise<Uint8Array> {
  const uaPublic = unb64u(uaPublicB64);
  const authSecret = unb64u(authB64);
  let asPrivate: CryptoKey;
  let asPublic: Uint8Array;
  if (test) {
    asPrivate = await crypto.subtle.importKey("jwk", privateJwk(test.senderPrivate, test.senderPublic), { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    asPublic = test.senderPublic;
  } else {
    const kp = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    asPrivate = kp.privateKey;
    asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  }
  const uaKey = await crypto.subtle.importKey("raw", uaPublic as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPrivate, 256));

  // IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || 0 || ua_public || as_public)
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = test?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  // one record: payload + 0x02 (last-record delimiter), no padding
  const key = await crypto.subtle.importKey("raw", cek as BufferSource, { name: "AES-GCM" }, false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, key, concat(payload, new Uint8Array([2])) as BufferSource));

  // header: salt(16) | record size (uint32, 4096) | key id length (65) | key id = as_public
  const rs = new Uint8Array([0, 0, 0x10, 0]);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/** VAPID Authorization header value for an endpoint (RFC 8292). */
export async function vapidAuth(endpoint: string, v: Vapid, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const pub = unb64u(v.publicKey);
  const key = await crypto.subtle.importKey("jwk", privateJwk(unb64u(v.privateKey), pub), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const header = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: v.subject })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${header}.${claims}`) as BufferSource));
  return `vapid t=${header}.${claims}.${b64u(sig)}, k=${v.publicKey}`;
}

/**
 * Send one notification. Returns the push service's status: 201 = sent,
 * 404 / 410 = the subscription is gone (delete it).
 */
export async function sendPush(sub: PushSubscriptionKeys, message: unknown, v: Vapid): Promise<number> {
  const body = await encryptPayload(enc.encode(JSON.stringify(message)), sub.p256dh, sub.auth);
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidAuth(sub.endpoint, v),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "high",
    },
    body: body as BodyInit,
  });
  await res.body?.cancel();
  return res.status;
}
