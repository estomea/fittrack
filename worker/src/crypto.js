// FitTrack bot — crypto.js
// Random tokens, SHA-256 and constant-time comparison on the Web Crypto API
// (works the same in Cloudflare Workers and in Node for the tests).

const enc = new TextEncoder();

/** Bytes → base64url without padding (safe for URLs, headers and Telegram deep links). */
export function base64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Cryptographically random token: 32 bytes → 43 base64url characters. */
export function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return base64url(buf);
}

/** 43-character base64url string produced by randomToken(32). */
export const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
/** UUID v4 as produced by crypto.randomUUID(). */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** SHA-256 of a UTF-8 string, lower-case hex (64 characters). */
export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(text)));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Constant-time comparison of two strings. Uses crypto.subtle.timingSafeEqual
 * when the runtime has it (Cloudflare Workers), otherwise an XOR loop over the
 * whole buffer. Callers compare hashes, so both sides normally have the same length.
 */
export function timingSafeEqual(a, b) {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  if (x.length !== y.length) {
    let sink = 0;
    for (let i = 0; i < x.length; i += 1) sink |= x[i] ^ x[i];
    return sink !== sink; // always false, after the same amount of work
  }
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (subtle && typeof subtle.timingSafeEqual === 'function') return subtle.timingSafeEqual(x, y);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

/** Compare a received secret with the expected one by hashing both first (equal lengths, no length leak). */
export async function secretEquals(received, expected) {
  if (typeof received !== 'string' || typeof expected !== 'string' || !expected) return false;
  const [h1, h2] = await Promise.all([sha256Hex(received), sha256Hex(expected)]);
  return timingSafeEqual(h1, h2);
}
