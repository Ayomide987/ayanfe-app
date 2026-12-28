// Owner notifications: metadata only. Never pass letter/answer/Care/report
// details, gift messages, passwords or tokens here — sanitize() also drops
// private-looking keys as a second line of defence.
const mailer = require('./mailer');
const DEFAULT_RECIPIENTS = ['alongeayomide2018@gmail.com'];
const BLOCKED = /(body|answer|care|detail|message|note|password|pass|token|secret|question|title|intro|name|email|slug|ref)/i;
function recipients() {
  const raw = process.env.ADMIN_NOTIFICATION_EMAILS || process.env.SUPER_ADMIN_EMAILS || '';
  const list = raw.split(',').map(s => s.trim().toLowerCase()).filter(s => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));
  return list.length ? [...new Set(list)] : DEFAULT_RECIPIENTS;
}
function isAdmin(user) { return !!user && recipients().includes(String(user.email || '').toLowerCase()); }
function sanitize(meta = {}) {
  const out = {};
  for (const [k, v] of Object.entries(meta || {})) {
    if (BLOCKED.test(k)) continue;
    if (v === null || ['string','number','boolean'].includes(typeof v))
      out[k] = typeof v === 'string' ? v.slice(0, 120) : v;
  }
  return out;
}
async function notify(db, eventType, dedupeKey, summary, meta = {}) {
  const cleanMeta = sanitize(meta);
  const cleanSummary = String(summary || eventType).replace(/[\r\n]+/g, ' ').slice(0, 240);
  let row;
  try {
    const r = (await db.prepare(`INSERT OR IGNORE INTO admin_notifications
      (event_type,dedupe_key,summary,metadata_json) VALUES(?,?,?,?)`)
      .run(eventType, dedupeKey, cleanSummary, JSON.stringify(cleanMeta)));
    if (!r.changes) return { created: false, deduped: true };
    row = (await db.prepare('SELECT * FROM admin_notifications WHERE id=?').get(r.lastInsertRowid));
  } catch (e) { console.error('[ayanfe] admin notification store failed:', e.message); return { created: false, error: e.message }; }
  const lines = Object.entries(cleanMeta).map(([k,v]) => `${k}: ${v}`);
  const text = `${cleanSummary}\n\nEvent: ${eventType}\nTime (UTC): ${row.created_at}\n${lines.join('\n')}\n\nMetadata only — no private couple content is included. Open /admin in Ayanfe for the notification inbox.`;
  let sent = 0, configured = false;
  for (const to of recipients()) {
    const r = await mailer.sendMail({ to, subject: `[Ayanfe] ${cleanSummary}`, text,
      html: `<p>${cleanSummary.replace(/[<>&]/g,'')}</p><pre>${text.replace(/[<>&]/g,'')}</pre>` });
    configured = configured || !!r.configured; if (r.sent) sent++;
  }
  try { (await db.prepare('UPDATE admin_notifications SET email_status=? WHERE id=?')
    .run(sent ? 'sent' : (configured ? 'failed' : 'not_configured'), row.id)); } catch {}
  return { created: true, id: row.id, emailSent: sent, configured };
}
function fire(promise) { Promise.resolve(promise).catch(e => console.error('[ayanfe] admin notify failed:', e.message)); }
module.exports = { notify, fire, recipients, isAdmin, sanitize };
