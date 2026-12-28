// Ayanfe email automation — consent, dedupe, triggers and the lifecycle
// scheduler. Templates: lib/email-templates.js. Transport: lib/mailer.js.
//
// CONSENT MODEL (NDPA / GDPR-safe defaults, chosen deliberately):
//   transactional — welcome, partner connected, letter answers, gift
//     reveal, premium receipt, renewal reminder, premium expiry, password
//     reset. Service mail necessary to run the account / a payment the
//     user made. Always sent; no unsubscribe (that would break receipts
//     and security mail). Preferences link still included.
//   lifecycle — win-back only. DEFAULT OFF. Sent only after explicit
//     opt-in (signup checkbox field `emailLifecycleOptIn:true`, or the
//     preferences API). Marketing-adjacent mail needs prior consent.
//   nudges — daily-question + weekly-review reminders. DEFAULT ON: these
//     are reminders about the core product the user signed up for (the
//     daily question IS the product), capped (max 1 daily nudge/day,
//     quiet hours 22:00–08:00 local), with one-click unsubscribe in every
//     mail + List-Unsubscribe headers. Easy opt-out, never dark-patterned.
//   care — discreet partner reminder. DEFAULT OFF, and triple-gated (see
//     careCandidates): recipient opted in here AND she set Care sharing
//     to 'reminders' AND she recorded Care consent. Never contains dates.
// Existing users with no email_preferences row get these defaults.
//
// HONEST OFF: with no provider keys (EMAIL_PROVIDER/RESEND_API_KEY/
// BREVO_API_KEY/EMAIL_FROM) nothing is sent and nothing is faked. The
// scheduler runs in dry-run: it logs/returns what WOULD send and writes
// no email_log rows, so configuring keys later does not find its dedupe
// keys already burned. Non-transactional mail additionally requires
// EMAIL_UNSUB_SECRET (to sign unsubscribe links) and APP_ORIGIN (links
// are never built from Host headers); without either it is skipped and
// the reason is reported, never silently dropped. Transactional mail
// requires APP_ORIGIN too (preference/CTA links), same rule as password
// reset. EMAIL_PROVIDER=test is the test-suite outbox only.
//
// NO DOUBLE-SEND: every send claims an email_log row first; a partial
// unique index on dedupe_key (status 'sending'/'sent') makes a second
// claim fail. Provider failure marks the row 'failed', freeing the key
// so the next run retries. Stale 'sending' rows (>1h, crash mid-send)
// are failed by the scheduler so they cannot block a kind forever.
// email_log stores no address/body — only user, kind, category, key.
const crypto = require('crypto');
const mailer = require('./mailer');
const templates = require('./email-templates');
const C = require('./content');

const CATEGORIES = ['lifecycle', 'nudges', 'care'];
const DEFAULTS = { lifecycle: false, nudges: true, care: false };
const QUIET_START = 22, QUIET_END = 8; // local hours, non-transactional

// Same validation as server.js appOrigin(): https only (http localhost),
// never Host/x-forwarded headers.
function appOrigin() {
  const raw = process.env.APP_ORIGIN; if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.username || u.password) return null;
    if (u.protocol === 'https:') return u.origin;
    if (u.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(u.hostname)) return u.origin;
    return null;
  } catch { return null; }
}

// ---------- preferences ----------
async function ensurePrefs(db, userId, { lifecycleOptIn = false } = {}) {
  (await db.prepare(`INSERT OR IGNORE INTO email_preferences(user_id,lifecycle,nudges,care,lifecycle_consent_at)
    VALUES(?,?,?,?,?)`).run(userId, lifecycleOptIn ? 1 : 0, DEFAULTS.nudges ? 1 : 0,
    DEFAULTS.care ? 1 : 0, lifecycleOptIn ? new Date().toISOString() : null));
  return (await getPrefs(db, userId));
}
async function getPrefs(db, userId) {
  const row = (await db.prepare('SELECT * FROM email_preferences WHERE user_id=?').get(userId));
  if (!row) return { ...DEFAULTS, lifecycleConsentAt: null, careConsentAt: null,
    updatedAt: null, isDefault: true };
  return {
    lifecycle: !!row.lifecycle, nudges: !!row.nudges, care: !!row.care,
    lifecycleConsentAt: row.lifecycle_consent_at || null,
    careConsentAt: row.care_consent_at || null,
    updatedAt: row.updated_at || null, isDefault: false,
  };
}
// Category metadata for the preferences API/UI, so clients never hard-code
// labels or guess which categories exist. Transactional is listed by the
// API separately: it is always on and is NOT a preference.
const CATEGORY_INFO = [
  { id: 'lifecycle', label: 'Lifecycle', default: DEFAULTS.lifecycle,
    description: 'Occasional win-back email if you drift away. Opt-in only.' },
  { id: 'nudges', label: 'Reminders', default: DEFAULTS.nudges,
    description: 'Daily-question and weekly-review reminders. On by default, off any time.' },
  { id: 'care', label: 'Care reminders', default: DEFAULTS.care,
    description: 'A discreet partner reminder. Needs your opt-in here plus your partner sharing Care reminders.' },
];
// partial: {lifecycle?, nudges?, care?} booleans only (validated by caller
// for the API; re-validated here so no other caller can coerce truthiness
// into consent). Turning lifecycle/care ON stamps consent time (first
// time only); turning OFF keeps the stamp as the consent audit record —
// account deletion removes the row entirely.
async function setPrefs(db, userId, partial) {
  // Unknown keys are an error, never silently dropped: a client sending
  // {transactional:false} or a typo'd category must learn it did nothing,
  // not believe mail was turned off.
  if (!partial || typeof partial !== 'object' || Array.isArray(partial))
    throw new Error('preferences must be an object');
  for (const k of Object.keys(partial))
    if (!CATEGORIES.includes(k)) throw new Error(`unknown email preference "${k}"`);
  (await ensurePrefs(db, userId));
  const cur = (await getPrefs(db, userId));
  const next = { ...cur };
  for (const k of CATEGORIES) {
    if (partial[k] === undefined) continue;
    if (typeof partial[k] !== 'boolean') throw new Error(`${k} must be true or false`);
    next[k] = partial[k];
  }
  const now = new Date().toISOString();
  (await db.prepare(`UPDATE email_preferences SET lifecycle=?,nudges=?,care=?,
      lifecycle_consent_at=COALESCE(lifecycle_consent_at,?),
      care_consent_at=COALESCE(care_consent_at,?),updated_at=? WHERE user_id=?`)
    .run(next.lifecycle ? 1 : 0, next.nudges ? 1 : 0, next.care ? 1 : 0,
      next.lifecycle && !cur.lifecycle ? now : null,
      next.care && !cur.care ? now : null, now, userId));
  return (await getPrefs(db, userId));
}

// ---------- signed unsubscribe tokens ----------
// v1.<userId>.<category>.<base64url HMAC-SHA256>. No expiry: an old email
// must always be able to unsubscribe. The token only ever turns mail OFF.
function unsubSecret() {
  const s = process.env.EMAIL_UNSUB_SECRET;
  return (typeof s === 'string' && s.length >= 16) ? s : null;
}
function signUnsubscribe(userId, category) {
  const secret = unsubSecret(); if (!secret) return null;
  const sig = crypto.createHmac('sha256', secret)
    .update(`unsub:${userId}:${category}`).digest('base64url');
  return `v1.${userId}.${category}.${sig}`;
}
function verifyUnsubscribe(token) {
  const secret = unsubSecret(); if (!secret || typeof token !== 'string') return null;
  const m = token.match(/^v1\.(\d{1,15})\.(lifecycle|nudges|care|all)\.([A-Za-z0-9_-]{20,})$/);
  if (!m) return null;
  const expect = crypto.createHmac('sha256', secret)
    .update(`unsub:${m[1]}:${m[2]}`).digest('base64url');
  const a = Buffer.from(m[3]), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return { userId: +m[1], category: m[2] };
}
function unsubscribeUrl(origin, userId, category) {
  const token = signUnsubscribe(userId, category);
  return (origin && token) ? `${origin}/email/unsubscribe?token=${token}` : null;
}
// scope: 'category' (the token's category) or 'all' non-transactional.
async function applyUnsubscribe(db, token, scope = 'category') {
  const v = verifyUnsubscribe(token); if (!v) return null;
  const user = (await db.prepare('SELECT id FROM users WHERE id=?').get(v.userId));
  if (!user) return null; // deleted account: same generic failure, no oracle
  const off = (scope === 'all' || v.category === 'all')
    ? { lifecycle: false, nudges: false, care: false }
    : { [v.category]: false };
  (await setPrefs(db, v.userId, off));
  return { userId: v.userId, category: v.category, scope, preferences: (await getPrefs(db, v.userId)) };
}

// ---------- core send ----------
const providerReady = () => process.env.EMAIL_PROVIDER === 'test' || mailer.configured();

// sendEmail(db, { user, kind, category, dedupeKey, build, dryRun, mailerImpl })
// build(ctx) -> template result. Never throws; returns a result object:
// { sent, skipped, reason, dryRun, wouldSend }.
async function sendEmail(db, { user, kind, category, dedupeKey, build, dryRun = false, mailerImpl }) {
  const skip = reason => ({ sent: false, skipped: true, reason, kind, userId: user?.id });
  try {
    if (!user || !user.email) return skip('no-recipient');
    const origin = appOrigin();
    if (!origin) return skip('no-app-origin');
    if (category !== 'transactional') {
      if (!(await getPrefs(db, user.id))[category]) return skip('not-consented');
      if (!unsubSecret()) return skip('no-unsub-secret');
    }
    if (dedupeKey) {
      const prior = (await db.prepare(
        "SELECT id FROM email_log WHERE dedupe_key=? AND status IN ('sending','sent')").get(dedupeKey));
      if (prior) return skip('duplicate');
    }
    if (dryRun) return { sent: false, skipped: false, dryRun: true, wouldSend: true, kind, userId: user.id, category };
    if (!providerReady()) return skip('not-configured'); // honest off, no log row burned
    const unsub = category === 'transactional' ? null : unsubscribeUrl(origin, user.id, category);
    const mail = build({ origin, unsubscribeUrl: unsub });
    if (mail.category !== category) return skip('category-mismatch');
    // Claim the dedupe key BEFORE sending (unique partial index).
    let logId = null;
    try {
      logId = (await db.prepare(`INSERT INTO email_log(user_id,kind,category,dedupe_key,status)
        VALUES(?,?,?,?, 'sending')`).run(user.id, kind, category, dedupeKey || null)).lastInsertRowid;
    } catch (e) {
      if (/UNIQUE/.test(e.message)) return skip('duplicate');
      throw e;
    }
    const headers = unsub ? {
      'List-Unsubscribe': `<${unsub}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    } : undefined;
    const send = mailerImpl ? mailerImpl.sendMail.bind(mailerImpl) : mailer.sendMail;
    let result;
    try {
      result = await send({ to: user.email, subject: mail.subject, text: mail.text, html: mail.html, headers });
    } catch (e) { result = { configured: true, sent: false, error: e.message }; }
    if (result.sent) {
      (await db.prepare("UPDATE email_log SET status='sent',provider=?,sent_at=? WHERE id=?")
        .run(result.provider || process.env.EMAIL_PROVIDER || null, new Date().toISOString(), logId));
      return { sent: true, skipped: false, kind, userId: user.id, category };
    }
    (await db.prepare("UPDATE email_log SET status='failed',error=? WHERE id=?")
      .run(String(result.error || 'not sent').slice(0, 200), logId));
    return { sent: false, skipped: false, reason: 'send-failed', kind, userId: user.id, category };
  } catch (e) {
    console.error(`[ayanfe] email ${kind} failed:`, e.message);
    return { sent: false, skipped: false, reason: 'error', kind, userId: user?.id };
  }
}
// Fire-and-forget wrapper for request handlers: mail must NEVER break or
// delay the request that triggered it.
function fire(promise) {
  Promise.resolve(promise).catch(e => console.error('[ayanfe] email trigger failed:', e.message));
}
const freshUser = async (db, id) => id ? (await db.prepare('SELECT * FROM users WHERE id=?').get(id)) : null;

// ---------- triggers (called from server.js, fire-and-forget) ----------
async function onRegister(db, userId) {
  const user = (await freshUser(db, userId)); if (!user) return;
  return (await sendEmail(db, { user, kind: 'welcome', category: 'transactional',
    dedupeKey: `welcome:${user.id}`,
    build: ctx => templates.welcome(ctx, { name: user.name }) }));
}
async function onPartnerConnected(db, userAId, userBId, coupleId) {
  const a = (await freshUser(db, userAId)), b = (await freshUser(db, userBId));
  if (!a || !b) return;
  return Promise.all([
    (await sendEmail(db, { user: a, kind: 'partner-connected', category: 'transactional',
      dedupeKey: `partner-connected:${coupleId}:${a.id}`,
      build: ctx => templates.partnerConnected(ctx, { name: a.name, partnerName: b.name }) })),
    (await sendEmail(db, { user: b, kind: 'partner-connected', category: 'transactional',
      dedupeKey: `partner-connected:${coupleId}:${b.id}`,
      build: ctx => templates.partnerConnected(ctx, { name: b.name, partnerName: a.name }) })),
  ]);
}
async function onLetterAnswer(db, { letterId, answerId, fromName }) {
  const letter = (await db.prepare('SELECT * FROM letters WHERE id=?').get(letterId));
  if (!letter) return;
  const creator = (await freshUser(db, letter.creator_id)); if (!creator) return;
  return (await sendEmail(db, { user: creator, kind: 'letter-answers', category: 'transactional',
    dedupeKey: `letter-answer:${answerId}`,
    build: ctx => templates.letterAnswers(ctx,
      { name: creator.name, fromName, letterTitle: letter.title }) }));
}
// ONLY after webhook activation — re-checked here so a caller mistake can
// never leak a pending surprise gift to the recipient.
async function onGiftActivated(db, giftId) {
  const gift = (await db.prepare('SELECT * FROM premium_gifts WHERE id=?').get(giftId));
  if (!gift || gift.status !== 'active') return;
  const payer = (await freshUser(db, gift.payer_id));
  const recipient = (await freshUser(db, gift.recipient_id));
  const jobs = [];
  if (payer) jobs.push((await sendEmail(db, { user: payer, kind: 'premium-receipt',
    category: 'transactional', dedupeKey: `receipt:gift:${gift.id}`,
    build: ctx => templates.premiumReceipt(ctx, { name: payer.name, plan: gift.plan,
      amount: gift.amount, currency: gift.currency, expiresAt: gift.expires_at,
      giftKind: gift.kind, recipientName: recipient?.name, providerRef: gift.provider_ref }) })));
  if (gift.kind === 'gift' && recipient && recipient.id !== gift.payer_id)
    jobs.push((await sendEmail(db, { user: recipient, kind: 'gift-reveal',
      category: 'transactional', dedupeKey: `reveal:gift:${gift.id}`,
      build: ctx => templates.giftReveal(ctx, { name: recipient.name,
        payerName: payer?.name, plan: gift.plan, expiresAt: gift.expires_at,
        message: gift.message }) })));
  return Promise.all(jobs);
}

// ---------- time helpers ----------
function localParts(tz, now) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'Africa/Lagos',
      weekday: 'short', hour: 'numeric', hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const get = t => parts.find(p => p.type === t)?.value;
    return { weekday: get('weekday'), hour: +get('hour') % 24,
      date: `${get('year')}-${get('month')}-${get('day')}` };
  } catch { return localParts('Africa/Lagos', now); }
}
const inQuietHours = hour => hour >= QUIET_START || hour < QUIET_END;
const parseDbTime = v => {
  if (!v) return null;
  const d = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(v) ? v.replace(' ', 'T') + 'Z' : v);
  return isNaN(d) ? null : d;
};
const dayDiff = (a, b) => Math.round((Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 864e5);

// ---------- scheduler candidates ----------
// Each returns [{user, kind, category, dedupeKey, build, priority}].
// Selection only — consent/quiet/dedupe/provider checks happen in
// sendEmail + runLifecycle, so dry-run and real runs select identically.

async function dailyNudgeCandidates(db, now) {
  // The daily question is keyed to the UTC couple-day (server coupleDay()),
  // so answer state is read for that day; TIMING is each user's local
  // clock. Rule (documented in README): partner answered + you haven't →
  // nudge from 09:00 your local time; neither answered → nudge from
  // 18:00 local, but only once the UTC question is at least 8h old (so
  // UTC-behind zones are not nudged minutes after the question rolls
  // over). Quiet hours 22:00–08:00 always. One per user per couple-day.
  const day = now.toISOString().slice(0, 10);
  const out = [];
  const couples = (await db.prepare('SELECT * FROM couples').all());
  for (const couple of couples) {
    const members = (await db.prepare('SELECT * FROM users WHERE couple_id=?').all(couple.id));
    if (members.length !== 2) continue;
    const answers = (await db.prepare('SELECT user_id FROM daily_answers WHERE couple_id=? AND day=?')
      .all(couple.id, day)).map(r => r.user_id);
    if (answers.length >= 2) continue;
    const question = C.questionForDay(couple.id + ':' + (couple.created_at || ''), day, couple.created_at);
    for (const user of members) {
      if (answers.includes(user.id)) continue;
      const partner = members.find(m => m.id !== user.id);
      const partnerAnswered = answers.includes(partner.id);
      const local = localParts(user.tz, now);
      if (inQuietHours(local.hour)) continue;
      if (partnerAnswered ? local.hour < 9
          : (local.hour < 18 || now.getUTCHours() < 8)) continue;
      out.push({ user, kind: 'daily-nudge', category: 'nudges', priority: 3,
        dedupeKey: `daily-nudge:${user.id}:${day}`,
        build: ctx => templates.dailyQuestionNudge(ctx, { name: user.name,
          partnerName: partner.name, partnerAnswered, question }) });
    }
  }
  return out;
}

async function weeklyCandidates(db, now) {
  // One review per couple per UTC week (server rule). Reminder window:
  // Friday from 17:00 local, or Sat/Sun daytime — once per user per week.
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const nextMonday = new Date(monday); nextMonday.setUTCDate(nextMonday.getUTCDate() + 7);
  const fmt = d => d.toISOString().slice(0, 19).replace('T', ' ');
  const weekKey = monday.toISOString().slice(0, 10);
  const out = [];
  for (const couple of (await db.prepare('SELECT * FROM couples').all())) {
    const members = (await db.prepare('SELECT * FROM users WHERE couple_id=?').all(couple.id));
    if (members.length !== 2) continue;
    const done = (await db.prepare('SELECT id FROM weekly_reviews WHERE couple_id=? AND created_at>=? AND created_at<?')
      .get(couple.id, fmt(monday), fmt(nextMonday)));
    if (done) continue;
    for (const user of members) {
      const local = localParts(user.tz, now);
      const due = (local.weekday === 'Fri' && local.hour >= 17 && local.hour < QUIET_START) ||
        (['Sat', 'Sun'].includes(local.weekday) && local.hour >= 9 && local.hour < QUIET_START);
      if (!due) continue;
      const partner = members.find(m => m.id !== user.id);
      out.push({ user, kind: 'weekly-review', category: 'nudges', priority: 4,
        dedupeKey: `weekly-review:${user.id}:${weekKey}`,
        build: ctx => templates.weeklyReviewReminder(ctx,
          { name: user.name, partnerName: partner.name }) });
    }
  }
  return out;
}

async function lastActivity(db, user) {
  let latest = parseDbTime(user.created_at);
  const queries = [
    // daily_answers has no created_at; its UTC day is the activity date.
    "SELECT MAX(day) || ' 12:00:00' t FROM daily_answers WHERE user_id=?",
    'SELECT MAX(created_at) t FROM goal_checkins WHERE user_id=?',
    'SELECT MAX(created_at) t FROM weekly_reviews WHERE user_id=?',
    'SELECT MAX(created_at) t FROM letters WHERE creator_id=?',
  ];
  for (const q of queries) {
    const t = parseDbTime((await db.prepare(q).get(user.id))?.t);
    if (t && (!latest || t > latest)) latest = t;
  }
  if (user.couple_id) {
    const t = parseDbTime((await db.prepare(
      'SELECT MAX(updated_at) t FROM ludo_games WHERE couple_id=?').get(user.couple_id))?.t);
    if (t && (!latest || t > latest)) latest = t;
  }
  return latest;
}
async function winBackCandidates(db, now) {
  // Lifecycle opt-in only (enforced in sendEmail). Inactive >= 21 days,
  // account at least 21 days old, daytime local, at most one win-back per
  // inactivity spell (dedupe key carries the last-activity date) and
  // never more than one in 60 days even across spells.
  const out = [];
  for (const user of (await db.prepare('SELECT * FROM users').all())) {
    const created = parseDbTime(user.created_at);
    if (!created || now - created < 21 * 864e5) continue;
    const last = (await lastActivity(db, user));
    if (!last || now - last < 21 * 864e5) continue;
    const local = localParts(user.tz, now);
    if (local.hour < 9 || local.hour >= 20) continue;
    const recent = (await db.prepare(`SELECT id FROM email_log WHERE user_id=? AND kind='win-back'
      AND status='sent' AND sent_at>?`).get(user.id, new Date(now - 60 * 864e5).toISOString()));
    if (recent) continue;
    const partner = user.couple_id
      ? (await db.prepare('SELECT name FROM users WHERE couple_id=? AND id<>?').get(user.couple_id, user.id)) : null;
    out.push({ user, kind: 'win-back', category: 'lifecycle', priority: 5,
      dedupeKey: `win-back:${user.id}:${last.toISOString().slice(0, 10)}`,
      build: ctx => templates.winBack(ctx, { name: user.name, partnerName: partner?.name }) });
  }
  return out;
}

// A gift is "superseded" when another active gift already covers past its
// expiry (stacked purchase) — no renewal/expiry mail for the old one.
async function superseded(db, gift) {
  return !!(await db.prepare(`SELECT id FROM premium_gifts WHERE id<>? AND status='active'
      AND expires_at>? AND (payer_id=? OR (couple_id IS NOT NULL AND couple_id=?))`)
    .get(gift.id, gift.expires_at, gift.payer_id, gift.couple_id));
}
const PLAN_AMOUNTS = { monthly: 1000, yearly: 10000 }; // mirror server PLANS
async function renewalCandidates(db, now) {
  // Transactional billing notice, 3 days before expiry (window: expires
  // within (now, now+3d]; dedupe makes hourly/daily cron send it once).
  // Renewal 'none' = they cancelled renewal: no reminder. 'partner' =
  // partner accepted takeover: remind the partner. Otherwise the payer.
  const out = [];
  const gifts = (await db.prepare(`SELECT * FROM premium_gifts WHERE status='active'
    AND expires_at>? AND expires_at<=? AND renewal<>'none'`)
    .all(now.toISOString(), new Date(now.getTime() + 3 * 864e5).toISOString()));
  for (const gift of gifts) {
    if ((await superseded(db, gift))) continue;
    const remindId = gift.renewal === 'partner' && gift.recipient_id
      ? gift.recipient_id : gift.payer_id;
    const user = (await freshUser(db, remindId)); if (!user) continue;
    out.push({ user, kind: 'renewal-reminder', category: 'transactional', priority: 1,
      dedupeKey: `renewal:${gift.id}:${String(gift.expires_at).slice(0, 10)}`,
      build: ctx => templates.renewalReminder(ctx, { name: user.name, plan: gift.plan,
        amount: PLAN_AMOUNTS[gift.plan] || gift.amount, currency: gift.currency,
        expiresAt: gift.expires_at }) });
  }
  return out;
}
async function expiryCandidates(db, now) {
  // Expired within the last 3 days (cron-miss tolerant), not superseded,
  // and the payer is not covered by anything else. Payer always; the
  // gift recipient only while still in the gift's couple.
  const out = [];
  const gifts = (await db.prepare(`SELECT * FROM premium_gifts WHERE status='active'
    AND expires_at<=? AND expires_at>?`)
    .all(now.toISOString(), new Date(now.getTime() - 3 * 864e5).toISOString()));
  for (const gift of gifts) {
    if ((await superseded(db, gift))) continue;
    const payer = (await freshUser(db, gift.payer_id));
    if (payer?.premium_until && payer.premium_until > now.toISOString()) continue;
    const targets = [];
    if (payer) targets.push(payer);
    if (gift.kind === 'gift' && gift.recipient_id && gift.recipient_id !== gift.payer_id) {
      const recipient = (await freshUser(db, gift.recipient_id));
      if (recipient && gift.couple_id && recipient.couple_id === gift.couple_id)
        targets.push(recipient);
    }
    for (const user of targets)
      out.push({ user, kind: 'premium-expiry', category: 'transactional', priority: 1,
        dedupeKey: `expiry:${gift.id}:${user.id}:${String(gift.expires_at).slice(0, 10)}`,
        build: ctx => templates.premiumExpiry(ctx, { name: user.name,
          plan: gift.plan, expiresAt: gift.expires_at }) });
  }
  return out;
}

async function careCandidates(db, now) {
  // Triple gate, all required:
  //  1. she recorded explicit Care consent (care_settings.consent_at) AND
  //     set sharing='reminders' — consent to THIS partner (dissolveCouple
  //     resets sharing to private, so a new partner never inherits it);
  //  2. the recipient partner opted in to care email (preferences.care,
  //     default off — enforced again in sendEmail);
  //  3. timing: expected start (her logged cycle estimate) is 1–3 days
  //     ahead of the recipient's local date, recipient local 09:00–20:00.
  // The email itself contains no dates and no cycle wording (template
  // takes no date input). Sharing='dates' does NOT enable this email —
  // she consented to showing a date in-app, not to reminder emails.
  const out = [];
  const settings = (await db.prepare(
    "SELECT * FROM care_settings WHERE sharing='reminders' AND consent_at IS NOT NULL").all());
  for (const s of settings) {
    const her = (await freshUser(db, s.user_id));
    if (!her?.couple_id) continue;
    const partner = (await db.prepare('SELECT * FROM users WHERE couple_id=? AND id<>?')
      .get(her.couple_id, her.id));
    if (!partner) continue;
    const cycleLen = (Number.isInteger(s.cycle_len) && s.cycle_len >= 15 && s.cycle_len <= 60)
      ? s.cycle_len : 28;
    const last = (await db.prepare('SELECT start_date FROM care_logs WHERE user_id=? ORDER BY start_date DESC')
      .all(her.id)).find(l => /^\d{4}-\d{2}-\d{2}$/.test(l.start_date || ''));
    if (!last) continue;
    // Roll the estimate forward to the next expected start (same math as
    // the in-app Care predictions).
    let expected = new Date(last.start_date + 'T12:00:00Z');
    expected.setUTCDate(expected.getUTCDate() + cycleLen);
    const todayUtc = now.toISOString().slice(0, 10);
    const overdue = dayDiff(todayUtc, expected.toISOString().slice(0, 10));
    if (overdue >= 0)
      expected.setUTCDate(expected.getUTCDate() + cycleLen * (Math.floor(overdue / cycleLen) + 1));
    const expectedDate = expected.toISOString().slice(0, 10);
    const local = localParts(partner.tz, now);
    const ahead = dayDiff(expectedDate, local.date);
    if (ahead < 1 || ahead > 3) continue;
    if (local.hour < 9 || local.hour >= 20) continue;
    out.push({ user: partner, kind: 'care-reminder', category: 'care', priority: 2,
      dedupeKey: `care:${her.id}:${partner.id}:${expectedDate}`,
      build: ctx => templates.careReminder(ctx, { name: partner.name, partnerName: her.name }) });
  }
  return out;
}

// ---------- scheduler ----------
async function runLifecycle(db, { now = new Date(), dryRun = false, limit, mailerImpl } = {}) {
  const batchLimit = Number.isInteger(limit) && limit > 0 ? limit
    : (parseInt(process.env.EMAIL_LIFECYCLE_BATCH_LIMIT, 10) > 0
      ? parseInt(process.env.EMAIL_LIFECYCLE_BATCH_LIMIT, 10) : 200);
  // Honest off: no provider → dry-run, whatever the caller asked for.
  const effectiveDryRun = dryRun || !providerReady();
  if (!effectiveDryRun) {
    // Crash recovery: a 'sending' claim older than 1h never completed.
    try {
      (await db.prepare(`UPDATE email_log SET status='failed',error='stale sending claim'
        WHERE status='sending' AND created_at<datetime('now','-1 hour')`).run());
    } catch (e) { console.error('[ayanfe] email_log cleanup skipped:', e.message); }
  }
  const candidates = [
    ...(await renewalCandidates(db, now)), ...(await expiryCandidates(db, now)),
    ...(await careCandidates(db, now)), ...(await dailyNudgeCandidates(db, now)),
    ...(await weeklyCandidates(db, now)), ...(await winBackCandidates(db, now)),
  ].sort((a, b) => a.priority - b.priority);
  const summary = { dryRun: effectiveDryRun, providerConfigured: providerReady(),
    candidates: candidates.length, sent: 0, wouldSend: [], skipped: {}, failed: 0,
    limit: batchLimit, capped: false };
  const perUser = new Map();
  let processed = 0;
  for (const cand of candidates) {
    if (processed >= batchLimit) { summary.capped = true; break; }
    if ((perUser.get(cand.user.id) || 0) >= 2) { // max 2 scheduler mails/user/run
      summary.skipped['per-user-cap'] = (summary.skipped['per-user-cap'] || 0) + 1; continue;
    }
    const r = await sendEmail(db, { ...cand, dryRun: effectiveDryRun, mailerImpl });
    if (r.wouldSend) {
      summary.wouldSend.push({ userId: cand.user.id, kind: cand.kind, category: cand.category });
      perUser.set(cand.user.id, (perUser.get(cand.user.id) || 0) + 1); processed++;
    } else if (r.sent) {
      summary.sent++; perUser.set(cand.user.id, (perUser.get(cand.user.id) || 0) + 1); processed++;
    } else if (r.skipped) {
      summary.skipped[r.reason] = (summary.skipped[r.reason] || 0) + 1;
    } else summary.failed++;
  }
  return summary;
}

module.exports = {
  CATEGORIES, CATEGORY_INFO, DEFAULTS, appOrigin, ensurePrefs, getPrefs, setPrefs,
  signUnsubscribe, verifyUnsubscribe, unsubscribeUrl, applyUnsubscribe,
  sendEmail, fire, onRegister, onPartnerConnected, onLetterAnswer,
  onGiftActivated, runLifecycle, localParts, providerReady,
  _candidates: { dailyNudgeCandidates, weeklyCandidates, winBackCandidates,
    renewalCandidates, expiryCandidates, careCandidates },
};
