// Founding Couples: the first 100 paying couples (public offer, 27 Dec 2026).
// Rules, exactly as published on the website/terms:
// - A couple becomes Founding on its FIRST successful Premium payment
//   (monthly or yearly, pay-for-us or gift) while connected as a couple.
//   Solo payments do not count: the offer is for couples.
// - Rank is by payment-activation order, capped at 100, assigned inside the
//   same transaction that activates the payment, so concurrent webhooks
//   cannot oversell the 100. Ranks are never reused.
// - Badge: shown to both partners while they are that couple. It is a
//   historical honour; it survives a subscription lapse, but not a refund
//   of the awarding payment, and a new partner never inherits it.
// - Price-lock: yearly renewals stay at the locked amount (₦10,000) while
//   the couple's Premium stays continuously active. If Premium lapses
//   before a renewal checkout, the lock ends for good (terms say so) and
//   later yearly checkouts use the then-current price.
// - Roll-call: opt-in only, either partner can opt the couple in or out;
//   nothing is published by the app itself.
const CAP = 100;
const LOCK_AMOUNT = 10000; // NGN per year
const LOCK_CURRENCY = 'NGN';

async function rowForCouple(db, coupleId) {
  if (!coupleId) return null;
  return (await db.prepare('SELECT * FROM founding_couples WHERE couple_id=?').get(coupleId)) || null;
}
async function awardedCount(db) {
  return (await db.prepare('SELECT COUNT(*) n FROM founding_couples').get()).n;
}
// Call ONLY inside the activation transaction, after the gift row has been
// claimed active. Returns the founding row if this payment awarded (or had
// already awarded) founding status to the couple, else null.
async function awardOnActivation(db, gift) {
  if (!gift || !gift.couple_id) return null;
  // Postgres: serialize rank assignment across concurrent webhooks
  // (SQLite transactions already serialize). Lock is transaction-scoped.
  if (db.kind === 'postgres')
    await db.prepare('SELECT pg_advisory_xact_lock(728001)').get();
  const existing = (await rowForCouple(db, gift.couple_id));
  if (existing) return existing.status === 'active' ? existing : null;
  const n = (await awardedCount(db));
  if (n >= CAP) return null;
  (await db.prepare(`INSERT INTO founding_couples
    (couple_id,rank,gift_id,payer_id,lock_amount,lock_currency,status,awarded_at)
    VALUES(?,?,?,?,?,?,'active',CURRENT_TIMESTAMP)`)
    .run(gift.couple_id, n + 1, gift.id, gift.payer_id || null, LOCK_AMOUNT, LOCK_CURRENCY));
  return (await rowForCouple(db, gift.couple_id));
}
// Full refund/chargeback of the awarding payment revokes founding status.
// The rank is retired, never reissued: "first 100" stays literally true.
async function revokeOnRefund(db, gift) {
  if (!gift) return false;
  const r = (await db.prepare(`UPDATE founding_couples
    SET status='revoked',roll_call_opt_in=0,roll_call_name=NULL
    WHERE gift_id=? AND status='active'`).run(gift.id));
  return r.changes > 0;
}
// Price-lock is live only while Premium has never lapsed since the award.
// `premiumActive` is the couple's current entitlement; a checkout created
// after a lapse permanently ends the lock (recorded by noteLapseIfAny).
function priceLockActive(row, premiumActive) {
  return !!(row && row.status === 'active' && !row.lock_lost_at && premiumActive);
}
// Yearly amount this couple should be charged right now.
function yearlyAmount(row, premiumActive, currentYearlyAmount) {
  return priceLockActive(row, premiumActive) ? row.lock_amount : currentYearlyAmount;
}
// Record the lapse the first time we see the couple unsubscribed after the
// award, so renewing later cannot resurrect the lock. Safe to call on any
// premium read/checkout; no-op while Premium is active or before award.
async function noteLapseIfAny(db, coupleId, premiumActive) {
  if (!coupleId || premiumActive) return false;
  // A yearly renewal checkout already started (unpaid) holds the lock open
  // until it settles or expires as stale — paying a locked checkout a day
  // late must not forfeit the lock it was created under.
  const pending = (await db.prepare(`SELECT COUNT(*) n FROM premium_gifts
    WHERE couple_id=? AND plan='yearly' AND status='pending_payment'`).get(coupleId)).n;
  if (pending) return false;
  const r = (await db.prepare(`UPDATE founding_couples SET lock_lost_at=CURRENT_TIMESTAMP
    WHERE couple_id=? AND status='active' AND lock_lost_at IS NULL
      AND awarded_at < CURRENT_TIMESTAMP`).run(coupleId));
  return r.changes > 0;
}
function view(row, premiumActive) {
  if (!row || row.status !== 'active') return null;
  return {
    founding: true,
    rank: row.rank,
    cap: CAP,
    badge: 'Founding Couple',
    awardedAt: row.awarded_at,
    priceLock: {
      amount: row.lock_amount,
      currency: row.lock_currency,
      per: 'year',
      active: priceLockActive(row, premiumActive),
      lost: !!row.lock_lost_at,
      rule: 'Your yearly price stays locked while your Premium stays active. If it lapses, the lock ends.',
    },
    rollCall: { optIn: !!row.roll_call_opt_in, name: row.roll_call_name || null },
  };
}
async function offerView(db) {
  const awarded = (await awardedCount(db));
  return { cap: CAP, awarded, remaining: Math.max(0, CAP - awarded),
    lockAmount: LOCK_AMOUNT, lockCurrency: LOCK_CURRENCY,
    rule: 'The first 100 paying couples are Founding Couples: the ₦10,000/year price stays locked while Premium stays active, with a founding badge in the app.' };
}
module.exports = { CAP, LOCK_AMOUNT, LOCK_CURRENCY, rowForCouple, awardedCount,
  awardOnActivation, revokeOnRefund, priceLockActive, yearlyAmount,
  noteLapseIfAny, view, offerView };
