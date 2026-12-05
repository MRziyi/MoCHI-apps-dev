/**
 * Minimal Web Push sender (RFC 8030 + RFC 8291 aes128gcm + RFC 8292 VAPID)
 * using only node:crypto and fetch — no npm dependency.
 *
 * Why: the live site is deployed as a zip without node_modules and with
 * SCM_DO_BUILD_DURING_DEPLOYMENT=false, so `import('web-push')` threw
 * ERR_MODULE_NOT_FOUND on every send and /push/test returned 502.
 *
 * Errors thrown here carry { statusCode, reason, pushHost } so callers can
 * log and explain them. Keys, JWTs and full endpoints are never put on errors.
 */
import { createECDH, createHmac, createCipheriv, createPrivateKey, randomBytes, sign } from 'node:crypto';

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || '').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'), 'base64url');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();

export const DEFAULT_SUBJECT = '';

/** A VAPID subject Apple and others accept: mailto:x@y or an https URL, never localhost. */
const pushHosts = new Set([
  'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com',
]);

export function isSupportedPushEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password
      && (pushHosts.has(url.hostname) || url.hostname.endsWith('.notify.windows.com'));
  } catch {
    return false;
  }
}

export function cleanVapidSubject(raw) {
  const s = String(raw || '').trim();
  if (/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/i.test(s) && !/@localhost$/i.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.protocol === 'https:' && u.hostname && u.hostname !== 'localhost' && u.hostname.includes('.')) return u.origin;
  } catch { /* fall through */ }
  return DEFAULT_SUBJECT;
}

/** ES256 VAPID JWT for the push service origin. */
export function vapidAuthorization({ endpoint, subject, publicKey, privateKey, now = Date.now(), ttlSeconds = 3600 }) {
  const pub = fromB64u(publicKey);
  const d = fromB64u(privateKey);
  if (pub.length !== 65 || pub[0] !== 4) throw Object.assign(new Error('VAPID public key is not an uncompressed P-256 point.'), { statusCode: 0, reason: 'BadVapidPublicKey' });
  if (d.length !== 32) throw Object.assign(new Error('VAPID private key is not 32 bytes.'), { statusCode: 0, reason: 'BadVapidPrivateKey' });
  const key = createPrivateKey({
    key: { kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) },
    format: 'jwk',
  });
  const header = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now / 1000) + ttlSeconds,
    sub: cleanVapidSubject(subject),
  }));
  const signingInput = `${header}.${claims}`;
  const sig = sign('sha256', Buffer.from(signingInput), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${signingInput}.${b64u(sig)}, k=${b64u(pub)}`;
}

/** RFC 8291 aes128gcm body for one record. */
export function encryptPayload(plaintext, { p256dh, auth }, { salt = randomBytes(16), ecdh = null } = {}) {
  const uaPublic = fromB64u(p256dh);
  const authSecret = fromB64u(auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) {
    throw Object.assign(new Error('Push subscription keys are malformed.'), { statusCode: 0, reason: 'BadSubscriptionKeys' });
  }
  const local = ecdh || createECDH('prime256v1');
  if (!ecdh) local.generateKeys();
  const asPublic = local.getPublicKey();
  const ecdhSecret = local.computeSecret(uaPublic);
  const prkKey = hmac(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic, Buffer.from([1])]);
  const ikm = hmac(prkKey, keyInfo);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01', 'binary')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01', 'binary')).subarray(0, 12);
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const data = Buffer.concat([Buffer.from(plaintext), Buffer.from([2])]);
  const ct = Buffer.concat([cipher.update(data), cipher.final(), cipher.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic, ct]);
}

/**
 * POST one notification. Resolves { statusCode } on 2xx; throws an Error with
 * { statusCode, reason, pushHost } otherwise. reason is the push service's
 * short reason (Apple: {"reason":"BadJwtToken"}), capped to 120 chars.
 */
export async function sendWebPush(subscription, payload, { publicKey, privateKey, subject, ttl = 3600, urgency = 'high', fetchImpl = fetch, now = Date.now() } = {}) {
  const endpoint = String(subscription?.endpoint || '');
  if (!isSupportedPushEndpoint(endpoint)) throw new Error('Unsupported push service.');
  const pushHost = new URL(endpoint).host;
  const body = encryptPayload(typeof payload === 'string' ? payload : JSON.stringify(payload), subscription.keys || {});
  const headers = {
    Authorization: vapidAuthorization({ endpoint, subject, publicKey, privateKey, now }),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    'Content-Length': String(body.length),
    TTL: String(Math.max(0, Math.round(ttl))),
    Urgency: urgency,
  };
  let res;
  try {
    res = await fetchImpl(endpoint, { method: 'POST', headers, body, redirect: 'error', signal: AbortSignal.timeout(15_000) });
  } catch (err) {
    throw Object.assign(new Error('The push service could not be reached.'), { statusCode: 0, reason: err?.name === 'TimeoutError' ? 'Timeout' : 'NetworkError', pushHost });
  }
  if (res.status >= 200 && res.status < 300) return { statusCode: res.status };
  let text = '';
  try { text = await res.text(); } catch { /* */ }
  let reason = '';
  try { reason = JSON.parse(text)?.reason || ''; } catch { /* not JSON */ }
  if (!reason) reason = text.replace(/\s+/g, ' ').trim();
  throw Object.assign(new Error(`Push service returned ${res.status}`), { statusCode: res.status, reason: reason.slice(0, 120), pushHost });
}
