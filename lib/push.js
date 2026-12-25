// Push notifications — subscription storage is live; sending is FCM-ready
// and honest when unconfigured (nothing is faked as delivered).
//
// Launch-week wiring (Alonge's accounts):
//  - Native (Play/App Store builds): create the Firebase project, put
//    google-services.json / GoogleService-Info.plist in the native apps,
//    and set FCM_PROJECT_ID + FCM_ACCESS_TOKEN (OAuth2 token minted from
//    the Firebase service account; refresh it in the deploy environment,
//    or swap token minting in here once the service account exists).
//    Native apps register with platform 'fcm' and endpoint = device token.
//  - Web/PWA: generate a VAPID keypair, set VAPID_PUBLIC_KEY (served to
//    the browser via /api/push/config) + VAPID_PRIVATE_KEY. Web-push
//    payload encryption (RFC 8291) is NOT implemented yet — web
//    subscriptions are stored and will send once that lands or via FCM.
// Until FCM env exists, sendToUser returns {configured:false, sent:0}.
//
// Honesty rule: `configured` means "a sender can actually deliver right
// now" (FCM). A VAPID public key alone only lets browsers SUBSCRIBE; it
// must never report configured:true while no web sender exists.

function fcmProjectId() {
  const id = process.env.FCM_PROJECT_ID;
  // Project ids are lowercase alphanumerics/hyphens; anything else would
  // be URL injection into the FCM endpoint, so treat it as unconfigured.
  return (typeof id === 'string' && /^[a-z0-9][a-z0-9-]{2,62}$/.test(id)) ? id : null;
}
function configured() {
  return !!(fcmProjectId() && process.env.FCM_ACCESS_TOKEN);
}
function webPushConfigured() {
  // Flip only when the RFC 8291 sender lands AND both VAPID keys exist.
  return false;
}
function publicConfig() {
  return { configured: configured(),
    fcmConfigured: configured(),
    webPushConfigured: webPushConfigured(),
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
    note: configured()
      ? 'Push sending is live for native (FCM) devices; web subscriptions are stored.'
      : 'Push sending is not configured yet — subscriptions are stored, nothing is sent or faked.' };
}

// FCM says this token will never work again (app uninstalled, token
// rotated): prune the row so it stops counting against the device cap
// and every future send. Auth/quota/server errors must NOT prune.
function isDeadToken(status, bodyText) {
  if (status === 404) return true;
  return /UNREGISTERED|registration-token-not-registered|InvalidRegistration/i
    .test(bodyText || '');
}

async function sendToUser(db, userId, { title, body, data = {} } = {}) {
  const subs = db.prepare('SELECT * FROM push_subscriptions WHERE user_id=?').all(userId);
  if (typeof title !== 'string' || !title.trim() ||
      typeof body !== 'string' || !body.trim())
    return { configured: configured(), sent: 0, subscriptions: subs.length,
      failures: [{ error: 'title and body are required' }] };
  if (!configured()) return { configured: false, sent: 0, subscriptions: subs.length,
    reason: 'FCM not configured (FCM_PROJECT_ID/FCM_ACCESS_TOKEN missing) — nothing sent.' };
  // FCM data payload: string values only, bounded so a caller bug cannot
  // push an unbounded blob through a notification.
  const cleanData = {};
  if (data && typeof data === 'object' && !Array.isArray(data))
    for (const [k, v] of Object.entries(data).slice(0, 20))
      if (v !== null && v !== undefined && typeof v !== 'object')
        cleanData[String(k).slice(0, 64)] = String(v).slice(0, 256);
  let sent = 0, pruned = 0; const failures = [];
  for (const sub of subs) {
    if (sub.platform !== 'fcm') { failures.push({ id: sub.id, error: 'web-push sender not wired yet' }); continue; }
    try {
      const r = await fetch(
        `https://fcm.googleapis.com/v1/projects/${fcmProjectId()}/messages:send`,
        { method: 'POST', signal: AbortSignal.timeout(10000),
          headers: { Authorization: `Bearer ${process.env.FCM_ACCESS_TOKEN}`,
            'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { token: sub.endpoint,
            notification: { title: title.slice(0, 120), body: body.slice(0, 512) },
            data: cleanData } }) });
      if (!r.ok) {
        const text = await r.text().catch(() => '');
        if (isDeadToken(r.status, text)) {
          db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(sub.id);
          pruned++;
          failures.push({ id: sub.id, error: `fcm ${r.status} (dead token pruned)` });
        } else failures.push({ id: sub.id, error: `fcm ${r.status}` });
        continue;
      }
      sent++;
    } catch (e) { failures.push({ id: sub.id, error: e.message }); }
  }
  return { configured: true, sent, pruned, subscriptions: subs.length, failures };
}

module.exports = { configured, webPushConfigured, publicConfig, sendToUser };
