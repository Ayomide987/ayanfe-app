// Squad (squadco.com) payment shapes — documented payload first, defensive
// variants second. No keys live here; the secret comes from server env.
//
// Documented webhook (docs.squadco.com/webhook-direct-url, checked
// 22 Dec 2026 in launch/SQUAD-ACCOUNT-PREP.md §8):
//   { "Event": "charge_successful", "TransactionRef": "…",
//     "Body": { "amount": 100000, "transaction_ref": "…",
//               "transaction_status": "Success", "currency": "NGN",
//               "meta": { "gift_id": …, … }, "is_recurring": false } }
// Signed HMAC-SHA512 over the raw body bytes with the merchant secret key,
// header `x-squad-encrypted-body` (hex). There is no separate webhook secret.
//
// Defensive variants also accepted (older SDKs / verify responses / our own
// pre-fix tests): lowercase event/data/metadata, Body.meta_data, meta as a
// JSON string, amount as a digit string. Acceptance is still strict: exact
// success semantics, no negative state anywhere, kobo integer amount.
const crypto = require('crypto');

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const str = v => (typeof v === 'string' ? v.trim() : '');

// Strict id shape: booleans/objects must not coerce (+true === 1 once
// satisfied a payer_id check for user 1).
function metaId(v) {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === 'string' && /^\d{1,15}$/.test(v.trim())) return +v.trim();
  return null;
}
// Amount in kobo: integer number, or a plain digit string. No floats,
// no "1000.00", no booleans — ₦1,000 is 100000 and nothing else.
function koboAmount(v) {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return v;
  if (typeof v === 'string' && /^\d{1,15}$/.test(v.trim())) return +v.trim();
  return null;
}
function refStr(v) {
  if (typeof v === 'string' || typeof v === 'number') {
    const s = String(v).trim();
    if (s && s.length <= 200) return s;
  }
  return '';
}
function parseMeta(v) {
  if (isObj(v)) return v;
  if (typeof v === 'string' && v.trim().startsWith('{')) {
    try { const p = JSON.parse(v); if (isObj(p)) return p; } catch {}
  }
  return null;
}

const SUCCESS_EVENTS = new Set(['charge_successful', 'charge_success', 'success',
  'successful', 'transaction_success', 'payment_success', 'charge.success',
  'payment.successful']);
const SUCCESS_STATUSES = new Set(['success', 'successful', 'completed', 'complete', 'paid']);
const REFUND_EVENTS = new Set(['refund_successful', 'charge_refunded', 'refund',
  'transaction_refunded', 'refund_success', 'charge.refunded']);
const CHARGEBACK_EVENTS = new Set(['chargeback', 'chargeback_created', 'dispute',
  'dispute_created', 'charge.dispute', 'chargeback_successful']);
const NEGATIVE = /fail|unsuccess|declin|revers|cancel|pending|abandon|expired|void/;

// Normalise any Squad-shaped payload. Returns:
// { kind: 'success'|'refund'|'chargeback'|'other', event, status, ref,
//   gatewayRef, amount (kobo int|null), currency, meta }
function parseWebhook(body) {
  const out = { kind: 'other', event: '', status: '', ref: '', gatewayRef: '',
    amount: null, currency: '', meta: {} };
  if (!isObj(body)) return out;
  const data = isObj(body.Body) ? body.Body
    : isObj(body.body) ? body.body
    : isObj(body.data) ? body.data : body;
  out.event = str(body.Event || body.event || data.Event || data.event).toLowerCase();
  out.status = str(data.transaction_status || data.status || body.transaction_status ||
    body.status).toLowerCase();
  out.ref = refStr(data.transaction_ref ?? data.reference ?? body.TransactionRef ??
    body.transaction_ref ?? body.reference);
  out.gatewayRef = refStr(data.gateway_ref ?? data.gateway_transaction_ref ??
    body.gateway_ref ?? body.gateway_transaction_ref);
  out.amount = koboAmount(data.amount);
  out.currency = str(data.currency).toUpperCase();
  out.meta = parseMeta(data.meta) || parseMeta(data.meta_data) ||
    parseMeta(data.metadata) || parseMeta(body.meta) || {};

  const states = [out.event, out.status].filter(Boolean);
  const negative = states.some(s => NEGATIVE.test(s));
  const refundish = REFUND_EVENTS.has(out.event) ||
    /refund/.test(out.event) || out.status === 'refunded';
  const chargebackish = CHARGEBACK_EVENTS.has(out.event) || /chargeback|dispute/.test(out.event);

  if (chargebackish && !/fail|declin|cancel|won|resolved_in_merchant/.test(states.join(' '))) {
    out.kind = 'chargeback';
  } else if (refundish && !negative &&
      (!out.status || SUCCESS_STATUSES.has(out.status) || out.status === 'refunded')) {
    // A refund only revokes when it actually succeeded — refund_pending /
    // refund_failed must never strip a paying couple's Premium.
    out.kind = 'refund';
  } else if (!negative && !refundish && !chargebackish &&
      (SUCCESS_EVENTS.has(out.event) ||
        // Verify-response shape: no event, status Success.
        (!out.event && SUCCESS_STATUSES.has(out.status))) &&
      // Documented shape carries transaction_status "Success"; if a status
      // is present it must agree — charge_successful + Failed is not paid.
      (!out.status || SUCCESS_STATUSES.has(out.status))) {
    out.kind = 'success';
  }
  return out;
}

function verifySignature(rawBody, headerValue, secret) {
  if (!secret || !rawBody) return false;
  const sig = String(headerValue || '').trim().toUpperCase();
  const expect = crypto.createHmac('sha512', secret).update(rawBody)
    .digest('hex').toUpperCase();
  return sig.length === expect.length &&
    crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect));
}

// --- checkout initiation -------------------------------------------------
// Server-side initiate + checkout_url redirect: amount/metadata cannot be
// tampered client-side. Base URL: live https://api-d.squadco.com, sandbox
// https://sandbox-api-d.squadco.com — set SQUAD_API_BASE per environment.
// Only https is accepted (http only for a localhost mock in tests), so a
// stray env value can never send the secret key to a plaintext endpoint.
function apiBase() {
  const raw = (process.env.SQUAD_API_BASE || 'https://api-d.squadco.com').trim()
    .replace(/\/+$/, '');
  let u; try { u = new URL(raw); } catch { return null; }
  const local = ['127.0.0.1', 'localhost', '::1'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return null;
  if (u.username || u.password) return null;
  return raw;
}

// Initiate one checkout. Returns { checkoutUrl } or { error } — never
// throws, never marks anything paid. The caller stores transaction_ref on
// the gift row BEFORE calling, so the webhook can be matched even if this
// response is lost.
async function initiateCheckout({ secret, amountKobo, email, customerName,
    transactionRef, callbackUrl, meta }) {
  const base = apiBase();
  if (!base) return { error: 'SQUAD_API_BASE is not a valid https URL.' };
  // Squad docs disagree on the metadata field name (`metadata` in Payment
  // Modal docs, `meta_data` in initiate references; webhook returns `meta`).
  // Send both with identical content until sandbox proves which round-trips;
  // the webhook parser accepts either. No personal data beyond ids/plan.
  const payload = {
    amount: amountKobo, email, currency: 'NGN', initiate_type: 'inline',
    transaction_ref: transactionRef, customer_name: customerName || undefined,
    callback_url: callbackUrl || undefined,
    payment_channels: ['card', 'transfer', 'ussd', 'bank'],
    pass_charge: false, metadata: meta, meta_data: meta,
  };
  let res, text;
  try {
    res = await fetch(base + '/transaction/initiate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json',
        Authorization: 'Bearer ' + secret },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
    text = await res.text();
  } catch {
    return { error: 'Could not reach Squad to start checkout.' };
  }
  let data = null; try { data = JSON.parse(text); } catch {}
  const inner = isObj(data?.data) ? data.data : data;
  const checkoutUrl = str(inner?.checkout_url || inner?.checkoutUrl || inner?.url);
  if (!res.ok || !checkoutUrl || !/^https:\/\//.test(checkoutUrl))
    return { error: 'Squad did not return a checkout link.' };
  return { checkoutUrl };
}

// --- verify-poll fallback ------------------------------------------------
// If the webhook is lost (deploy, tunnel down, Squad retry exhausted), the
// payer's return to the app polls GET /transaction/verify/{ref} with the
// merchant secret. The response envelope is {status, success, message,
// data:{transaction_status, amount (kobo), currency, transaction_ref,
// gateway_ref, meta/meta_data}} — parseWebhook already normalises that
// shape (no Event, status Success). Activation still goes through the
// exact same amount/currency/meta/ref checks as the webhook; this
// function only fetches and normalises, it never marks anything paid.
// Returns { event } (parsed, kind may be 'other' = not paid yet) or
// { error } for unreachable / non-JSON / bad-base — never throws.
async function verifyTransaction({ secret, transactionRef }) {
  const base = apiBase();
  if (!base) return { error: 'SQUAD_API_BASE is not a valid https URL.' };
  const ref = refStr(transactionRef);
  if (!ref || !/^[A-Za-z0-9._-]+$/.test(ref))
    return { error: 'No checkout reference to verify.' };
  let res, text;
  try {
    res = await fetch(base + '/transaction/verify/' + encodeURIComponent(ref), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + secret },
      signal: AbortSignal.timeout(15000),
    });
    text = await res.text();
  } catch {
    return { error: 'Could not reach Squad to verify payment.' };
  }
  let data = null; try { data = JSON.parse(text); } catch {}
  if (!isObj(data)) return { error: 'Squad verification returned an unreadable response.' };
  // A 404 / success:false envelope is "not (yet) a successful payment",
  // not a transport failure: report it as a non-actionable event so the
  // caller keeps the gift pending and the payer can poll again.
  const event = parseWebhook(data);
  if (data.success === false || !res.ok) event.kind = 'other';
  // We queried by this exact ref over an authenticated channel; if the
  // response omits transaction_ref, the queried ref is the match. A
  // DIFFERENT ref in the response is left as-is so the caller's
  // reference-mismatch check rejects it.
  if (!event.ref) event.ref = ref;
  return { event, httpStatus: res.status };
}

module.exports = { parseWebhook, verifySignature, initiateCheckout,
  verifyTransaction, apiBase, metaId, koboAmount };
