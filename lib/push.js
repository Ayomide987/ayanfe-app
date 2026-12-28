// Push notifications — subscription storage + two real senders, honest
// when unconfigured (nothing is faked as delivered).
//
// Native (FCM HTTP v1): set FCM_PROJECT_ID (ayanfe-fa8de) and either
//   FCM_SERVICE_ACCOUNT_JSON — the Firebase service-account key JSON
//     (raw or base64), from Firebase console > Project settings >
//     Service accounts. Access tokens are minted + cached here.
//   or FCM_ACCESS_TOKEN — a pre-minted OAuth2 token (short-lived;
//     service-account JSON is the durable route).
//   Native apps register platform 'fcm', endpoint = device token.
// Web/PWA (RFC 8291 + VAPID, lib/webpush.js): set VAPID_PUBLIC_KEY,
//   VAPID_PRIVATE_KEY, VAPID_SUBJECT (scripts/gen-vapid.js makes a pair).
//   Browsers subscribe with the public key via /api/push/config.
//
// Honesty rule: `configured` means at least one sender can actually
// deliver right now. A VAPID public key alone only lets browsers
// SUBSCRIBE; it never reports configured:true by itself.

const crypto = require('node:crypto');
const webpush = require('./webpush');

function fcmProjectId() {
  const id = process.env.FCM_PROJECT_ID;
  // Project ids are lowercase alphanumerics/hyphens; anything else would
  // be URL injection into the FCM endpoint, so treat it as unconfigured.
  return (typeof id === 'string' && /^[a-z0-9][a-z0-9-]{2,62}$/.test(id)) ? id : null;
}
function serviceAccount() {
  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith('{') ? raw
      : Buffer.from(raw, 'base64').toString('utf8');
    const sa = JSON.parse(text);
    if (!sa.client_email || !sa.private_key ||
        !String(sa.private_key).includes('BEGIN PRIVATE KEY')) return null;
    if (sa.project_id && fcmProjectId() && sa.project_id !== fcmProjectId())
      return null; // key for a different project: never send cross-project
    return sa;
  } catch { return null; }
}
function fcmConfigured() {
  return !!(fcmProjectId() &&
    (process.env.FCM_ACCESS_TOKEN || serviceAccount()));
}
function webPushConfigured() { return webpush.configured(); }
function configured() { return fcmConfigured() || webPushConfigured(); }
function publicConfig() {
  const fcm = fcmConfigured(), web = webPushConfigured();
  return { configured: fcm || web,
    fcmConfigured: fcm,
    webPushConfigured: web,
    // Only a well-formed key is served; a bogus env value must not break
    // browser subscribe with a cryptic PushManager error.
    vapidPublicKey: webpush.publicKey(),
    note: fcm && web ? 'Push sending is live for native (FCM) and web devices.'
      : fcm ? 'Push sending is live for native (FCM) devices; web subscriptions are stored.'
      : web ? 'Push sending is live for web devices; native subscriptions are stored.'
      : 'Push sending is not configured yet — subscriptions are stored, nothing is sent or faked.' };
}

// --- FCM OAuth2 token minting (service-account JWT -> access token) ---
let tokenCache = { token: null, expiresAt: 0 };
async function mintAccessToken(sa, fetchFn = fetch,
    nowSec = Math.floor(Date.now() / 1000)) {
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email, sub: sa.client_email,
    aud: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    iat: nowSec, exp: nowSec + 3600 })}`;
  const signature = crypto.sign('sha256', Buffer.from(unsigned),
    sa.private_key).toString('base64url');
  const r = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${signature}` }) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || !data.access_token)
    throw new Error(`fcm token mint failed (${r.status})`);
  return { token: data.access_token,
    expiresAt: Date.now() + Math.max(60, (data.expires_in || 3600) - 120) * 1000 };
}
async function fcmAccessToken() {
  if (process.env.FCM_ACCESS_TOKEN) return process.env.FCM_ACCESS_TOKEN;
  if (tokenCache.token && tokenCache.expiresAt > Date.now())
    return tokenCache.token;
  const sa = serviceAccount();
  if (!sa) throw new Error('FCM not configured');
  tokenCache = await mintAccessToken(sa);
  return tokenCache.token;
}

// FCM says this token will never work again (app uninstalled, token
// rotated): prune the row so it stops counting against the device cap
// and every future send. Auth/quota/server errors must NOT prune.
function isDeadToken(status, bodyText) {
  if (status === 404) return true;
  return /UNREGISTERED|registration-token-not-registered|InvalidRegistration/i
    .test(bodyText || '');
}

async function sendToUser(db, userId, { title, body, data = {}, url } = {}) {
  const subs = (await db.prepare('SELECT * FROM push_subscriptions WHERE user_id=?').all(userId));
  if (typeof title !== 'string' || !title.trim() ||
      typeof body !== 'string' || !body.trim())
    return { configured: configured(), sent: 0, subscriptions: subs.length,
      failures: [{ error: 'title and body are required' }] };
  if (!configured()) return { configured: false, sent: 0, subscriptions: subs.length,
    reason: 'Push not configured (FCM_PROJECT_ID + service account, or VAPID keys, missing) — nothing sent.' };
  const cleanTitle = title.slice(0, 120), cleanBody = body.slice(0, 512);
  // Same-origin app path only — a notification must never carry an
  // attacker-supplied absolute URL (service worker re-checks too).
  const cleanUrl = (typeof url === 'string' && /^\/(?![/\\])/.test(url))
    ? url.slice(0, 256) : '/';
  const cleanData = {};
  if (data && typeof data === 'object' && !Array.isArray(data))
    for (const [k, v] of Object.entries(data).slice(0, 20))
      if (v !== null && v !== undefined && typeof v !== 'object')
        cleanData[String(k).slice(0, 64)] = String(v).slice(0, 256);
  cleanData.url = cleanUrl;

  let sent = 0, pruned = 0; const failures = [];
  const prune = async sub => {
    (await db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(sub.id));
    pruned++; };
  for (const sub of subs) {
    if (sub.platform === 'web') {
      if (!webPushConfigured()) {
        failures.push({ id: sub.id, error: 'web-push not configured (VAPID keys missing)' });
        continue; }
      const r = await webpush.sendWebPush(sub,
        JSON.stringify({ title: cleanTitle, body: cleanBody, url: cleanUrl }));
      if (r.ok) sent++;
      else {
        if (r.dead) (await prune(sub));
        failures.push({ id: sub.id,
          error: `web-push ${r.status || r.error}${r.dead ? ' (dead subscription pruned)' : ''}` });
      }
      continue;
    }
    if (sub.platform !== 'fcm') {
      failures.push({ id: sub.id, error: `platform ${sub.platform} sender not wired` });
      continue; }
    if (!fcmConfigured()) {
      failures.push({ id: sub.id, error: 'FCM not configured' }); continue; }
    try {
      const r = await fetch(
        `https://fcm.googleapis.com/v1/projects/${fcmProjectId()}/messages:send`,
        { method: 'POST', signal: AbortSignal.timeout(10000),
          headers: { Authorization: `Bearer ${await fcmAccessToken()}`,
            'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { token: sub.endpoint,
            notification: { title: cleanTitle, body: cleanBody },
            data: cleanData,
            android: { priority: 'high',
              notification: { channel_id: 'ayanfe' } },
            apns: { payload: { aps: { sound: 'default' } } } } }) });
      if (!r.ok) {
        const text = await r.text().catch(() => '');
        if (isDeadToken(r.status, text)) {
          (await prune(sub));
          failures.push({ id: sub.id, error: `fcm ${r.status} (dead token pruned)` });
        } else failures.push({ id: sub.id, error: `fcm ${r.status}` });
        continue;
      }
      sent++;
    } catch (e) { failures.push({ id: sub.id, error: e.message }); }
  }
  return { configured: true, sent, pruned, subscriptions: subs.length, failures };
}

module.exports = { configured, fcmConfigured, webPushConfigured,
  publicConfig, sendToUser, _mintAccessToken: mintAccessToken,
  _serviceAccount: serviceAccount };
