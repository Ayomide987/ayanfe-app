// Pending Premium gift expiry — an unpaid checkout must not sit in
// 'pending_payment' forever: it counts against the payer's 10-pending cap,
// shows as a live "Cancel" row in the UI, and a surprise gift's message
// stays sealed in the database indefinitely.
//
// After the TTL (default 7 days — far longer than any Squad checkout
// session) the row becomes 'expired' and renewal stops. Expiry is
// housekeeping, NOT a refusal of payment: if Squad later proves the money
// actually landed (signed webhook or the verify-poll fallback), the gift
// still activates from 'expired'. Only an explicit payer cancel, a refund
// or a chargeback is terminal. See applySquadEvent in server.js.
//
// Run by: server boot + hourly timer + lazily before premium reads/writes,
// and scripts/maintain.js (nightly cron) for a stopped/long-lived process.
const DEFAULT_TTL_DAYS = 7;

function pendingGiftTtlDays(env = process.env) {
  const n = parseInt(env.PENDING_GIFT_TTL_DAYS, 10);
  return Number.isInteger(n) && n >= 1 && n <= 90 ? n : DEFAULT_TTL_DAYS;
}

// SQL fragments shared with scripts/maintain.js so the cron job and the
// in-server job can never drift. ttlDays is a validated integer, never
// user input, so interpolation is safe. datetime() parses both the
// CURRENT_TIMESTAMP format ('YYYY-MM-DD HH:MM:SS') and ISO strings;
// rows with a missing/unparseable created_at are kept (age unknown).
function expiryWhere(ttlDays) {
  return `status='pending_payment' AND created_at IS NOT NULL ` +
    `AND datetime(created_at) < datetime('now','-${ttlDays} days')`;
}
function expiryUpdateSql(ttlDays) {
  return `UPDATE premium_gifts SET status='expired',renewal='none' WHERE ${expiryWhere(ttlDays)}`;
}
function expiryCountSql(ttlDays) {
  return `SELECT COUNT(*) n FROM premium_gifts WHERE ${expiryWhere(ttlDays)}`;
}

// Expire stale pending gifts (DB clock). Returns how many rows changed.
// Tests backdate created_at rather than injecting a clock, so the tested
// path is the production path.
async function expirePendingGifts(db, { ttlDays = pendingGiftTtlDays() } = {}) {
  const ttl = Number.isInteger(ttlDays) && ttlDays >= 1 && ttlDays <= 90
    ? ttlDays : DEFAULT_TTL_DAYS;
  return (await db.prepare(expiryUpdateSql(ttl)).run()).changes;
}

module.exports = { DEFAULT_TTL_DAYS, pendingGiftTtlDays, expirePendingGifts,
  expiryUpdateSql, expiryCountSql };
