// Web Push sender — RFC 8291 (message encryption, aes128gcm) +
// RFC 8292 (VAPID), zero dependencies on node:crypto only.
//
// Env to activate (see scripts/gen-vapid.js):
//   VAPID_PUBLIC_KEY   base64url raw uncompressed P-256 point (65 bytes)
//   VAPID_PRIVATE_KEY  base64url raw P-256 private scalar (32 bytes)
//   VAPID_SUBJECT      mailto:you@example.com or https://your-site
// Until all three are present and valid, configured() is false and
// nothing is sent or faked. Keys are never logged.

const crypto = require('node:crypto');

const b64urlEncode = buf => Buffer.from(buf).toString('base64url');
function b64urlDecode(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(str)) return null;
  try { return Buffer.from(str, 'base64url'); } catch { return null; }
}

function vapidKeys() {
  const pub = b64urlDecode(process.env.VAPID_PUBLIC_KEY || '');
  const priv = b64urlDecode(process.env.VAPID_PRIVATE_KEY || '');
  const subject = process.env.VAPID_SUBJECT || '';
  if (!pub || pub.length !== 65 || pub[0] !== 0x04) return null;
  if (!priv || priv.length !== 32) return null;
  if (!/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/.test(subject)) return null;
  // The private scalar must actually derive the public point we serve to
  // browsers; a mismatched pair would make every push fail at the push
  // service, so treat it as unconfigured rather than "live but broken".
  try {
    const derived = publicFromPrivate(priv);
    if (!derived || !crypto.timingSafeEqual(derived, pub)) return null;
  } catch { return null; }
  return { pub, priv, subject };
}
function publicFromPrivate(privRaw) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(privRaw);
  return ecdh.getPublicKey(null, 'uncompressed');
}
function configured() { return !!vapidKeys(); }
function publicKey() {
  const pub = b64urlDecode(process.env.VAPID_PUBLIC_KEY || '');
  return (pub && pub.length === 65 && pub[0] === 0x04)
    ? b64urlEncode(pub) : null;
}

function hkdfExtract(salt, ikm) {
  return crypto.createHmac('sha256', salt).update(ikm).digest();
}
function hkdfExpand(prk, info, length) {
  // length <= 32 everywhere here, one block is enough, but stay general.
  const blocks = []; let prev = Buffer.alloc(0);
  for (let i = 1; blocks.reduce((n, b) => n + b.length, 0) < length; i++) {
    prev = crypto.createHmac('sha256', prk)
      .update(Buffer.concat([prev, info, Buffer.from([i])])).digest();
    blocks.push(prev);
  }
  return Buffer.concat(blocks).subarray(0, length);
}

// Encrypt one payload for one subscription (RFC 8291 §3 + RFC 8188
// aes128gcm single record). `opts` exists for deterministic tests only.
function encryptPayload({ p256dh, auth }, payload, opts = {}) {
  const uaPublic = b64urlDecode(p256dh || '');
  const authSecret = b64urlDecode(auth || '');
  if (!uaPublic || uaPublic.length !== 65 || uaPublic[0] !== 0x04)
    throw new Error('subscription p256dh key invalid');
  if (!authSecret || authSecret.length < 16)
    throw new Error('subscription auth secret invalid');
  const plaintext = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
  // Record size 4096: header 86 + tag 16 + delimiter 1 leaves 3993.
  if (plaintext.length > 3993) throw new Error('push payload too large');

  const ecdh = crypto.createECDH('prime256v1');
  if (opts.asPrivateKey) ecdh.setPrivateKey(opts.asPrivateKey);
  else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey(null, 'uncompressed');
  const ecdhSecret = ecdh.computeSecret(uaPublic);

  const prkKey = hkdfExtract(authSecret, ecdhSecret);
  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic]);
  const ikm = hkdfExpand(prkKey, keyInfo, 32);

  const salt = opts.salt || crypto.randomBytes(16);
  const prk = hkdfExtract(salt, ikm);
  const cek = hkdfExpand(prk,
    Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'), 16);
  const nonce = hkdfExpand(prk,
    Buffer.from('Content-Encoding: nonce\0', 'utf8'), 12);

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  // 0x02 = final-record delimiter, no extra padding (RFC 8188 §2).
  const ciphertext = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([0x02])])),
    cipher.final(), cipher.getAuthTag()]);

  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096, 0);
  return Buffer.concat([salt, rs, Buffer.from([asPublic.length]),
    asPublic, ciphertext]);
}

function vapidJwt(endpoint, keys, nowSec = Math.floor(Date.now() / 1000)) {
  const aud = new URL(endpoint).origin;
  const header = b64urlEncode(Buffer.from(JSON.stringify(
    { typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(Buffer.from(JSON.stringify(
    { aud, exp: nowSec + 12 * 3600, sub: keys.subject })));
  const signingInput = `${header}.${claims}`;
  const jwk = { kty: 'EC', crv: 'P-256',
    x: b64urlEncode(keys.pub.subarray(1, 33)),
    y: b64urlEncode(keys.pub.subarray(33, 65)),
    d: b64urlEncode(keys.priv) };
  const keyObject = crypto.createPrivateKey({ key: jwk, format: 'jwk' });
  const signature = crypto.sign('sha256', Buffer.from(signingInput),
    { key: keyObject, dsaEncoding: 'ieee-p1363' });
  return `${signingInput}.${b64urlEncode(signature)}`;
}

// Send to one web subscription. Returns {ok,status,dead} — dead means
// the push service says this subscription will never work again
// (404/410) and the row should be pruned. Never throws on HTTP errors.
async function sendWebPush(sub, payload, opts = {}) {
  const keys = opts.keys || vapidKeys();
  if (!keys) return { ok: false, configured: false, status: 0, dead: false,
    error: 'VAPID not configured' };
  let body;
  try {
    const keysJson = typeof sub.keys_json === 'string'
      ? JSON.parse(sub.keys_json) : (sub.keys || {});
    body = encryptPayload(
      { p256dh: keysJson.p256dh, auth: keysJson.auth }, payload, opts);
  } catch (e) {
    // A subscription without usable keys can never receive; prune it.
    return { ok: false, configured: true, status: 0, dead: true,
      error: e.message };
  }
  const fetchFn = opts.fetch || fetch;
  try {
    const r = await fetchFn(sub.endpoint, { method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: `vapid t=${vapidJwt(sub.endpoint, keys)}, k=${b64urlEncode(keys.pub)}`,
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(body.length),
        TTL: String(opts.ttl ?? 86400),
        Urgency: opts.urgency || 'normal',
      },
      body });
    // Drain so the socket can close; body text is not surfaced (it can
    // echo endpoint details we do not log).
    if (r && typeof r.text === 'function') await r.text().catch(() => '');
    const status = r ? r.status : 0;
    return { ok: status >= 200 && status < 300, configured: true, status,
      dead: status === 404 || status === 410,
      error: status >= 200 && status < 300 ? null : `push service ${status}` };
  } catch (e) {
    return { ok: false, configured: true, status: 0, dead: false,
      error: e.message };
  }
}

function generateVapidKeys() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return { publicKey: b64urlEncode(ecdh.getPublicKey(null, 'uncompressed')),
    privateKey: b64urlEncode(ecdh.getPrivateKey()) };
}

module.exports = { configured, publicKey, encryptPayload, vapidJwt,
  sendWebPush, generateVapidKeys, b64urlEncode, b64urlDecode };
