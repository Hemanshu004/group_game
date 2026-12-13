#!/usr/bin/env node
/**
 * Makes a VAPID key pair for raid alerts (web push). Run once: npm run vapid
 *
 *   NEXT_PUBLIC_VAPID_PUBLIC_KEY  → .env.local and Vercel (the browser needs it)
 *   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY → Supabase Edge Function secrets
 *
 * The private key is a secret: never commit it, never put it in Vercel or the browser.
 * Making a new pair later turns everyone's alerts off (they switch them on again in Settings).
 */
const b64u = (bytes) => Buffer.from(bytes).toString("base64url");
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
const priv = (await crypto.subtle.exportKey("jwk", kp.privateKey)).d;

console.log(`
Public key (safe to share):
  NEXT_PUBLIC_VAPID_PUBLIC_KEY=${pub}

Supabase secrets (keep the private key secret):
  VAPID_PUBLIC_KEY=${pub}
  VAPID_PRIVATE_KEY=${priv}
`);
