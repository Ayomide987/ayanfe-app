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

function configured() {
  return !!(process.env.FCM_PROJECT_ID && process.env.FCM_ACCESS_TOKEN);
}
function publicConfig() {
  return { configured: configured() || !!process.env.VAPID_PUBLIC_KEY,
    fcmConfigured: configured(),
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null };
}

async function sendToUser(db, userId, { title, body, data = {} }) {
  const subs = db.prepare('SELECT * FROM push_subscriptions WHERE user_id=?').all(userId);
  if (!configured()) return { configured: false, sent: 0, subscriptions: subs.length,
    reason: 'FCM not configured (FCM_PROJECT_ID/FCM_ACCESS_TOKEN missing) — nothing sent.' };
  let sent = 0; const failures = [];
  for (const sub of subs) {
    if (sub.platform !== 'fcm') { failures.push({ id: sub.id, error: 'web-push sender not wired yet' }); continue; }
    try {
      const r = await fetch(
        `https://fcm.googleapis.com/v1/projects/${process.env.FCM_PROJECT_ID}/messages:send`,
        { method: 'POST', signal: AbortSignal.timeout(10000),
          headers: { Authorization: `Bearer ${process.env.FCM_ACCESS_TOKEN}`,
            'Content-Type': 'application/json' },
          body: JSON.stringify({ message: { token: sub.endpoint,
            notification: { title, body },
            data: Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)])) } }) });
      if (!r.ok) throw new Error(`fcm ${r.status}`);
      sent++;
    } catch (e) { failures.push({ id: sub.id, error: e.message }); }
  }
  return { configured: true, sent, subscriptions: subs.length, failures };
}

module.exports = { configured, publicConfig, sendToUser };
