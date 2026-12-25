// Ayanfe email templates — branded HTML + plain text, zero dependencies.
//
// Brand: plum #4A1530, cream #FAF3E7, gold #C9973F. Tagline:
// "For the one you chose."
//
// Every template returns { subject, text, html, category } where category is
// one of:
//   'transactional' — service mail the user asked for / needs for their
//                     account or a payment (welcome, partner connected,
//                     letter answers, gift reveal, receipt, renewal and
//                     expiry notices, password reset). No unsubscribe
//                     footer: these are not marketing and cannot be opted
//                     out of while the account exists (documented in the
//                     preferences API + README). A "manage preferences"
//                     link is still included.
//   'lifecycle'     — win-back. Opt-in only (see lib/email-automation.js).
//   'nudges'        — daily-question and weekly-review reminders.
//   'care'          — discreet Care reminder to a partner, only with the
//                     explicit sharing consent described in
//                     lib/email-automation.js. The care template takes NO
//                     date/cycle input at all, by design: period dates can
//                     never leak into this email, whatever the caller does.
// Non-transactional templates REQUIRE an unsubscribeUrl; the automation
// layer refuses to send them without one (and without EMAIL_UNSUB_SECRET
// to sign it). All user-supplied content (names, letter titles, gift
// messages, questions) is HTML-escaped here — callers pass raw strings.
//
// Legal/footer placeholders are honest: the legal company name, postal
// address and support inbox are NOT invented. They stay as bracketed
// placeholders (matching legal/PRIVACY-POLICY.md) until launch fills them
// in; do not send lifecycle mail to real users before that is done.

const PLUM = '#4A1530';
const CREAM = '#FAF3E7';
const GOLD = '#C9973F';
const INK = '#3D1428';
const TAGLINE = 'For the one you chose.';
// Honest placeholders — replace at launch (CAC name, postal address, live
// support inbox on the verified sending domain). Never invent these.
const LEGAL_NAME_PLACEHOLDER = '[Legal company name — to be completed before launch]';
const POSTAL_PLACEHOLDER = '[Postal address — to be completed before launch]';
const SUPPORT_EMAIL = 'support@ayanfe.app'; // placeholder until domain/inbox live

const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Plain-text fields: strip CR/LF so a name can never break a subject line
// or smuggle extra headers/body structure into the text part.
const oneLine = s => String(s ?? '').replace(/[\r\n]+/g, ' ').trim();
const firstName = name => oneLine(name).split(/\s+/)[0] || 'love';

function fmtDate(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return oneLine(iso);
  return d.toLocaleDateString('en-GB',
    { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function fmtMoney(amount, currency) {
  const n = Number(amount);
  const num = Number.isFinite(n) ? n.toLocaleString('en-NG') : oneLine(amount);
  return (currency || 'NGN') === 'NGN' ? `₦${num}` : `${oneLine(currency)} ${num}`;
}
const planLabel = plan => plan === 'yearly' ? 'Premium yearly' : 'Premium monthly';

// Shared shell. `paragraphs` are already-escaped HTML strings; `textLines`
// are the plain-text equivalent. CTA is optional {label, url}.
function layout({ subject, category, preheader, heading, paragraphs, textLines,
  cta, origin, unsubscribeUrl, whyReceived }) {
  const prefsUrl = origin ? `${origin}/?email-preferences=1` : null;
  const nonTransactional = category !== 'transactional';
  const footerHtml = [
    `<p style="margin:0 0 8px">${esc(whyReceived)}</p>`,
    nonTransactional && unsubscribeUrl
      ? `<p style="margin:0 0 8px"><a href="${esc(unsubscribeUrl)}" style="color:${PLUM}">Unsubscribe from these emails</a>` +
        (prefsUrl ? ` · <a href="${esc(prefsUrl)}" style="color:${PLUM}">Manage email preferences</a>` : '') + `</p>`
      : (prefsUrl
        ? `<p style="margin:0 0 8px"><a href="${esc(prefsUrl)}" style="color:${PLUM}">Manage email preferences</a></p>` : ''),
    `<p style="margin:0">Ayanfe — ${esc(TAGLINE)}<br>${esc(LEGAL_NAME_PLACEHOLDER)}<br>${esc(POSTAL_PLACEHOLDER)}<br>` +
      `Support: <a href="mailto:${SUPPORT_EMAIL}" style="color:${PLUM}">${SUPPORT_EMAIL}</a> (placeholder until the domain is live)</p>`,
  ].join('');
  const footerText = [
    whyReceived,
    nonTransactional && unsubscribeUrl
      ? `Unsubscribe from these emails: ${unsubscribeUrl}` +
        (prefsUrl ? `\nManage email preferences: ${prefsUrl}` : '')
      : (prefsUrl ? `Manage email preferences: ${prefsUrl}` : ''),
    `Ayanfe — ${TAGLINE}`,
    LEGAL_NAME_PLACEHOLDER,
    POSTAL_PLACEHOLDER,
    `Support: ${SUPPORT_EMAIL} (placeholder until the domain is live)`,
  ].filter(Boolean).join('\n');
  const ctaHtml = cta
    ? `<p style="margin:26px 0 6px;text-align:center"><a href="${esc(cta.url)}" ` +
      `style="display:inline-block;background:${PLUM};color:${CREAM};text-decoration:none;` +
      `padding:14px 30px;border-radius:999px;font-weight:600;border:2px solid ${GOLD}">${esc(cta.label)}</a></p>`
    : '';
  const html =
`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:${PLUM};font-family:Georgia,'Times New Roman',serif">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PLUM};padding:32px 16px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${CREAM};border-radius:22px;border-top:6px solid ${GOLD}">
<tr><td style="padding:34px 32px 8px;text-align:center">
<div style="font-size:30px;color:${PLUM};letter-spacing:1px">Ayanfe</div>
<div style="font-size:14px;color:${GOLD};font-style:italic;margin-top:2px">${esc(TAGLINE)}</div>
</td></tr>
<tr><td style="padding:14px 32px 30px;color:${INK};font-size:17px;line-height:1.65">
<h1 style="font-size:27px;line-height:1.25;color:${PLUM};text-align:center;margin:6px 0 18px;font-weight:normal">${esc(heading)}</h1>
${paragraphs.map(p => `<p style="margin:0 0 14px">${p}</p>`).join('\n')}
${ctaHtml}
</td></tr>
<tr><td style="padding:18px 32px 28px;border-top:1px solid #E7D9BE;color:#7A5A68;font-size:13px;line-height:1.6;text-align:center;font-family:Arial,sans-serif">
${footerHtml}
</td></tr>
</table>
</td></tr></table>
</body></html>`;
  const text = [
    `Ayanfe — ${TAGLINE}`, '', heading, '',
    ...textLines,
    ...(cta ? ['', `${cta.label}: ${cta.url}`] : []),
    '', '—', footerText,
  ].join('\n');
  return { subject: oneLine(subject), text, html, category };
}

// Each builder takes ctx { origin, unsubscribeUrl } plus its own fields.
// origin may be null only for passwordReset (the reset URL carries it);
// the automation layer refuses to send anything without APP_ORIGIN.
const home = ctx => ctx.origin ? `${ctx.origin}/` : null;
const ctaHome = (ctx, label) => home(ctx) ? { label, url: home(ctx) } : null;

function welcome(ctx, { name }) {
  const n = firstName(name);
  return layout({
    subject: `Welcome to Ayanfe, ${n} 💌`, category: 'transactional',
    preheader: 'Your private home for two is ready.',
    heading: `Welcome home, ${n}`,
    paragraphs: [
      `Your Ayanfe home is ready — a private place for you and the one you chose, wherever you both are.`,
      `Next, connect with your partner: open the <strong>Us</strong> tab, create your invite code, and send it to them however you already talk. Then your daily question, shared goals, dates, letters and romantic Ludo all unlock together.`,
      `We will only email you about your account, your partner's activity that needs you, and payments — plus any reminders you choose in your email preferences. Nothing is sold, and your home stays private.`,
    ],
    textLines: [
      `Your Ayanfe home is ready — a private place for you and the one you chose, wherever you both are.`,
      `Next, connect with your partner: open the Us tab, create your invite code, and send it to them however you already talk. Then your daily question, shared goals, dates, letters and romantic Ludo all unlock together.`,
      `We will only email you about your account, your partner's activity that needs you, and payments — plus any reminders you choose in your email preferences.`,
    ],
    cta: ctaHome(ctx, 'Open Ayanfe'),
    origin: ctx.origin,
    whyReceived: 'You received this because you created an Ayanfe account with this email address.',
  });
}

function partnerConnected(ctx, { name, partnerName }) {
  const n = firstName(name), p = oneLine(partnerName) || 'Your partner';
  return layout({
    subject: `You and ${p} are connected 💌`, category: 'transactional',
    preheader: 'Your home for two is complete.',
    heading: 'Two hearts, one home',
    paragraphs: [
      `${esc(n)}, <strong>${esc(p)}</strong> is now connected with you on Ayanfe. Your home for two is complete.`,
      `Today's question is waiting for both of you — answer it, and your answers reveal to each other. Then set a goal together, plan a date, or challenge them to romantic Ludo.`,
    ],
    textLines: [
      `${n}, ${p} is now connected with you on Ayanfe. Your home for two is complete.`,
      `Today's question is waiting for both of you — answer it, and your answers reveal to each other.`,
    ],
    cta: ctaHome(ctx, 'Open your home'),
    origin: ctx.origin,
    whyReceived: 'You received this because your partner connected with your Ayanfe account.',
  });
}

function dailyQuestionNudge(ctx, { name, partnerName, partnerAnswered, question }) {
  const n = firstName(name), p = oneLine(partnerName) || 'Your partner';
  const subject = partnerAnswered
    ? `${p} answered today's question 💌`
    : `Today's question is waiting for you two 💌`;
  const lead = partnerAnswered
    ? `<strong>${esc(p)}</strong> has answered today's question, ${esc(n)} — yours is the only one missing. Answer it and both answers reveal together.`
    : `Neither of you has answered today's question yet, ${esc(n)}. One honest line each is enough to keep your streak alive.`;
  const leadText = partnerAnswered
    ? `${p} has answered today's question, ${n} — yours is the only one missing. Answer it and both answers reveal together.`
    : `Neither of you has answered today's question yet, ${n}. One honest line each is enough to keep your streak alive.`;
  return layout({
    subject, category: 'nudges',
    preheader: partnerAnswered ? 'Your answer reveals both.' : 'One line each keeps the streak.',
    heading: "Today's question",
    paragraphs: [lead,
      ...(question ? [`<em style="color:${PLUM}">“${esc(oneLine(question))}”</em>`] : [])],
    textLines: [leadText, ...(question ? [`"${oneLine(question)}"`] : [])],
    cta: ctaHome(ctx, "Answer today's question"),
    origin: ctx.origin, unsubscribeUrl: ctx.unsubscribeUrl,
    whyReceived: 'You received this daily-question reminder because nudges are on in your Ayanfe email preferences.',
  });
}

function giftReveal(ctx, { name, payerName, plan, expiresAt, message }) {
  // Surprise-safe by construction: the automation layer only builds this
  // after the payment webhook has ACTIVATED the gift. Never call it for a
  // pending gift.
  const n = firstName(name), payer = oneLine(payerName) || 'Your partner';
  return layout({
    subject: `${payer} gifted you Ayanfe Premium 💌`, category: 'transactional',
    preheader: 'Premium is unlocked for both of you.',
    heading: 'A gift, just for you',
    paragraphs: [
      `${esc(n)}, <strong>${esc(payer)}</strong> has gifted you <strong>${esc(planLabel(plan))}</strong> — Premium is now unlocked for both of you until <strong>${esc(fmtDate(expiresAt))}</strong>. You were never charged; this was their gift.`,
      ...(message ? [`Their note to you:<br><em style="color:${PLUM}">“${esc(oneLine(message))}”</em>`] : []),
      `Open Ayanfe to see your reveal, then enjoy unlimited goals and everything Premium unlocks, together.`,
    ],
    textLines: [
      `${n}, ${payer} has gifted you ${planLabel(plan)} — Premium is now unlocked for both of you until ${fmtDate(expiresAt)}. You were never charged; this was their gift.`,
      ...(message ? [`Their note to you: "${oneLine(message)}"`] : []),
      `Open Ayanfe to see your reveal.`,
    ],
    cta: ctaHome(ctx, 'Open your gift'),
    origin: ctx.origin,
    whyReceived: 'You received this because your partner gifted Premium to your Ayanfe account.',
  });
}

function premiumReceipt(ctx, { name, plan, amount, currency, expiresAt, giftKind, recipientName, providerRef }) {
  const n = firstName(name);
  const forWhom = giftKind === 'gift' && recipientName
    ? ` Your gift to <strong>${esc(oneLine(recipientName))}</strong> is active — Premium is unlocked for both of you.`
    : ` Premium is unlocked for both of you.`;
  const forWhomText = giftKind === 'gift' && recipientName
    ? ` Your gift to ${oneLine(recipientName)} is active — Premium is unlocked for both of you.`
    : ` Premium is unlocked for both of you.`;
  return layout({
    subject: `Your Ayanfe Premium receipt — ${fmtMoney(amount, currency)}`, category: 'transactional',
    preheader: 'Payment confirmed. Premium is active.',
    heading: 'Payment confirmed',
    paragraphs: [
      `Thank you, ${esc(n)}. Your payment of <strong>${esc(fmtMoney(amount, currency))}</strong> for <strong>${esc(planLabel(plan))}</strong> is confirmed.${forWhom}`,
      `Premium runs until <strong>${esc(fmtDate(expiresAt))}</strong>. This is a one payment for the period you chose — your partner is never charged, and renewal stays with you unless they personally accept taking it over.`,
      ...(providerRef ? [`Payment reference: <strong>${esc(oneLine(providerRef))}</strong>. Keep this email as your receipt.`] : [`Keep this email as your receipt.`]),
    ],
    textLines: [
      `Thank you, ${n}. Your payment of ${fmtMoney(amount, currency)} for ${planLabel(plan)} is confirmed.${forWhomText}`,
      `Premium runs until ${fmtDate(expiresAt)}. This is a one payment for the period you chose — your partner is never charged.`,
      ...(providerRef ? [`Payment reference: ${oneLine(providerRef)}. Keep this email as your receipt.`] : [`Keep this email as your receipt.`]),
    ],
    cta: ctaHome(ctx, 'Open Ayanfe Premium'),
    origin: ctx.origin,
    whyReceived: 'You received this receipt because you paid for Ayanfe Premium with this account.',
  });
}

function renewalReminder(ctx, { name, plan, amount, currency, expiresAt }) {
  const n = firstName(name);
  return layout({
    subject: `Your Ayanfe Premium renews soon — ends ${fmtDate(expiresAt)}`,
    category: 'transactional',
    preheader: 'Renew to keep Premium uninterrupted.',
    heading: 'Premium ends soon',
    paragraphs: [
      `${esc(n)}, your <strong>${esc(planLabel(plan))}</strong> ends on <strong>${esc(fmtDate(expiresAt))}</strong>.`,
      `Renewing is ${esc(fmtMoney(amount, currency))} for the next period and keeps Premium unlocked for both of you without a gap. If you do nothing, Premium simply ends on that date — you are not charged automatically by this email, and your home, answers and memories stay safe on the free plan.`,
    ],
    textLines: [
      `${n}, your ${planLabel(plan)} ends on ${fmtDate(expiresAt)}.`,
      `Renewing is ${fmtMoney(amount, currency)} for the next period. If you do nothing, Premium simply ends on that date — your home stays safe on the free plan.`,
    ],
    cta: ctaHome(ctx, 'Renew Premium'),
    origin: ctx.origin,
    whyReceived: 'You received this because Premium on your Ayanfe account is ending soon and renewal is with you.',
  });
}

function premiumExpiry(ctx, { name, plan, expiresAt }) {
  const n = firstName(name);
  return layout({
    subject: 'Your Ayanfe Premium has ended', category: 'transactional',
    preheader: 'Your home is safe on the free plan.',
    heading: 'Premium has ended',
    paragraphs: [
      `${esc(n)}, your <strong>${esc(planLabel(plan))}</strong> ended on <strong>${esc(fmtDate(expiresAt))}</strong>. Nothing is lost: your home, daily answers, goals, dates, letters and memories are all still here on the free plan.`,
      `Whenever you are ready, Premium unlocks unlimited goals and the full home again — one payment, both of you covered.`,
    ],
    textLines: [
      `${n}, your ${planLabel(plan)} ended on ${fmtDate(expiresAt)}. Nothing is lost — your home is still here on the free plan.`,
      `Whenever you are ready, Premium unlocks the full home again — one payment, both of you covered.`,
    ],
    cta: ctaHome(ctx, 'See Premium'),
    origin: ctx.origin,
    whyReceived: 'You received this because Premium on your Ayanfe account has ended.',
  });
}

function passwordReset(ctx, { resetUrl }) {
  // Keep the existing subject/copy essence; the reset URL is the FIRST URL
  // in the text part (the test outbox extracts it from there).
  return layout({
    subject: 'Reset your Ayanfe password 💌', category: 'transactional',
    preheader: 'Choose a new password within 1 hour.',
    heading: 'Reset your password',
    paragraphs: [
      `Someone asked to reset the password for your Ayanfe home.`,
      `Use the button below within <strong>1 hour</strong> to choose a new password. The link works once.`,
      `If this was not you, ignore this email — nothing changes, and your password stays as it is.`,
    ],
    textLines: [
      `Someone asked to reset the password for your Ayanfe home.`,
      `Open this link within 1 hour to choose a new password:\n${resetUrl}`,
      `If this was not you, ignore this email — nothing changes.`,
    ],
    cta: { label: 'Choose a new password', url: resetUrl },
    origin: ctx.origin,
    whyReceived: 'You received this because a password reset was requested for your Ayanfe account.',
  });
}

function letterAnswers(ctx, { name, fromName, letterTitle }) {
  // Never include the answers themselves in email — they live in the app.
  const n = firstName(name), from = oneLine(fromName) || 'Someone';
  const title = oneLine(letterTitle);
  return layout({
    subject: `${from} answered your letter 💌`, category: 'transactional',
    preheader: 'Their answers are sealed inside Ayanfe.',
    heading: 'Your letter was answered',
    paragraphs: [
      `${esc(n)}, <strong>${esc(from)}</strong> answered your letter${title ? ` <em style="color:${PLUM}">“${esc(title)}”</em>` : ''}.`,
      `Their answers are sealed inside Ayanfe — open your letter to read them. We never put letter answers in email.`,
    ],
    textLines: [
      `${n}, ${from} answered your letter${title ? ` "${title}"` : ''}.`,
      `Their answers are sealed inside Ayanfe — open your letter to read them. We never put letter answers in email.`,
    ],
    cta: ctaHome(ctx, 'Read their answers'),
    origin: ctx.origin,
    whyReceived: 'You received this because someone answered a letter you created on Ayanfe.',
  });
}

function weeklyReviewReminder(ctx, { name, partnerName }) {
  const n = firstName(name), p = oneLine(partnerName) || 'your partner';
  return layout({
    subject: 'Your weekly review together 💌', category: 'nudges',
    preheader: 'Grateful, hard, hopeful — three lines.',
    heading: 'This week, together',
    paragraphs: [
      `${esc(n)}, your weekly review with <strong>${esc(p)}</strong> is still open. Three honest lines are enough: what you are <strong>grateful</strong> for, what was <strong>hard</strong>, and what you are <strong>hopeful</strong> about.`,
      `Couples who look back together, grow together. It takes two minutes.`,
    ],
    textLines: [
      `${n}, your weekly review with ${p} is still open. Three honest lines: grateful, hard, hopeful.`,
      `It takes two minutes.`,
    ],
    cta: ctaHome(ctx, 'Write this week’s review'),
    origin: ctx.origin, unsubscribeUrl: ctx.unsubscribeUrl,
    whyReceived: 'You received this weekly-review reminder because nudges are on in your Ayanfe email preferences.',
  });
}

function winBack(ctx, { name, partnerName }) {
  const n = firstName(name);
  const withPartner = partnerName
    ? ` Your home with <strong>${esc(oneLine(partnerName))}</strong> is exactly as you left it — answers, goals, dates and all.`
    : ` Your home is exactly as you left it.`;
  const withPartnerText = partnerName
    ? ` Your home with ${oneLine(partnerName)} is exactly as you left it — answers, goals, dates and all.`
    : ` Your home is exactly as you left it.`;
  return layout({
    subject: `We miss you two, ${n} 💌`, category: 'lifecycle',
    preheader: 'Your home for two is still here.',
    heading: 'Your home misses you',
    paragraphs: [
      `It has been a little while, ${esc(n)}.${withPartner}`,
      `Today's question takes one honest line. Come back and answer it together — your streak can start fresh today.`,
    ],
    textLines: [
      `It has been a little while, ${n}.${withPartnerText}`,
      `Today's question takes one honest line. Come back and answer it together.`,
    ],
    cta: ctaHome(ctx, 'Come back home'),
    origin: ctx.origin, unsubscribeUrl: ctx.unsubscribeUrl,
    whyReceived: 'You received this because you opted in to Ayanfe lifecycle emails. You can unsubscribe below at any time.',
  });
}

function careReminder(ctx, { name, partnerName }) {
  // Discreet by design: no dates, no cycle/period wording anywhere in
  // subject, preheader or body — a lock-screen preview reveals nothing.
  // This template deliberately accepts no date input.
  const n = firstName(name), p = oneLine(partnerName) || 'your partner';
  return layout({
    subject: 'A gentle nudge 💌', category: 'care',
    preheader: 'A small kindness goes far this week.',
    heading: 'Show up soft',
    paragraphs: [
      `${esc(n)}, this could be a week to be extra gentle with <strong>${esc(p)}</strong>: their favourite snack, a little more patience, no big asks.`,
      `Small kindness, quietly given, is remembered. That is all — no reply needed, nothing to fix.`,
    ],
    textLines: [
      `${n}, this could be a week to be extra gentle with ${p}: their favourite snack, a little more patience, no big asks.`,
      `Small kindness, quietly given, is remembered.`,
    ],
    cta: ctaHome(ctx, 'Open Ayanfe'),
    origin: ctx.origin, unsubscribeUrl: ctx.unsubscribeUrl,
    whyReceived: 'You received this gentle reminder because Care reminders are on in your Ayanfe email preferences and your partner chose to share them with you.',
  });
}

module.exports = {
  PLUM, CREAM, GOLD, TAGLINE, esc, oneLine, fmtDate, fmtMoney,
  welcome, partnerConnected, dailyQuestionNudge, giftReveal, premiumReceipt,
  renewalReminder, premiumExpiry, passwordReset, letterAnswers,
  weeklyReviewReminder, winBack, careReminder,
};
