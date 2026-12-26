#!/usr/bin/env node
// Resend integration test harness — proves the email path end to end
// without guessing. The API key is read from env and never printed.
//
//   node scripts/test-email.js --dry-run
//     Renders every template, validates env shape, sends NOTHING.
//   EMAIL_PROVIDER=resend RESEND_API_KEY=re_... \
//   EMAIL_FROM=onboarding@resend.dev \
//   node scripts/test-email.js --to you@your-own-inbox
//     Sends ONE welcome test email. Before the ayanfe.app domain is
//     verified in Resend, onboarding@resend.dev only delivers to the
//     Resend account owner's email — that is expected, not a bug.
//     After domain verification set EMAIL_FROM=hello@ayanfe.app.
//
// Exit code 0 = pass, 1 = fail with the reason on stderr.

const templates = require('../lib/email-templates');
const mailer = require('../lib/mailer');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const toIdx = args.indexOf('--to');
const to = toIdx >= 0 ? args[toIdx + 1] : null;

function fail(msg) { console.error(`FAIL: ${msg}`); process.exit(1); }

// 1. Every template renders with subject/text/html and no placeholders.
const ctx = { origin: process.env.APP_ORIGIN || 'https://ayanfe-app.onrender.com',
  name: 'Test', partnerName: 'Love', specialName: 'Ayomi' };
const samples = {
  welcome: () => templates.welcome(ctx, {}),
  partnerConnected: () => templates.partnerConnected(ctx, {}),
  dailyNudge: () => templates.dailyQuestionNudge(ctx, {}),
  giftReveal: () => templates.giftReveal(ctx, { plan: 'monthly' }),
  premiumReceipt: () => templates.premiumReceipt(ctx,
    { plan: 'monthly', amount: 1000, currency: 'NGN' }),
  renewalReminder: () => templates.renewalReminder(ctx, {}),
  expiry: () => templates.premiumExpiry(ctx, {}),
  passwordReset: () => templates.passwordReset(ctx,
    { resetUrl: `${ctx.origin}/?reset=test-token` }),
  letterAnswers: () => templates.letterAnswers(ctx, {}),
  weeklyReview: () => templates.weeklyReviewReminder(ctx, {}),
  winBack: () => templates.winBack(ctx, {}),
  careReminder: () => templates.careReminder(ctx, {}),
};
let rendered = 0;
for (const [name, make] of Object.entries(samples)) {
  let mail;
  try { mail = make(); } catch (e) { fail(`template ${name} threw: ${e.message}`); }
  for (const field of ['subject', 'text', 'html'])
    if (!mail[field] || typeof mail[field] !== 'string')
      fail(`template ${name} missing ${field}`);
  if (/\{\{|undefined|NaN|\[object/.test(mail.subject + mail.text))
    fail(`template ${name} has placeholder/garbage in subject or text`);
  rendered++;
}
console.log(`templates: ${rendered}/${Object.keys(samples).length} render clean`);

// 2. Env shape (values never printed).
const provider = process.env.EMAIL_PROVIDER || '(unset)';
console.log(`EMAIL_PROVIDER=${provider} configured=${mailer.configured()} ` +
  `EMAIL_FROM=${process.env.EMAIL_FROM || '(unset)'}`);
if (provider === 'resend' && process.env.RESEND_API_KEY &&
    !process.env.RESEND_API_KEY.startsWith('re_'))
  fail('RESEND_API_KEY does not look like a Resend key (expected re_...)');

if (dryRun) {
  console.log('dry-run: nothing sent. Next: set EMAIL_PROVIDER=resend, ' +
    'RESEND_API_KEY, EMAIL_FROM and run with --to <your own inbox>.');
  process.exit(0);
}
if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to))
  fail('pass --to <your own inbox> for a live send, or --dry-run');
if (!mailer.configured())
  fail('mailer not configured: set EMAIL_PROVIDER=resend, ' +
    'RESEND_API_KEY and EMAIL_FROM first (nothing was sent)');

(async () => {
  const mail = templates.welcome(ctx, {});
  const result = await mailer.sendMail({ to,
    subject: `[Ayanfe test] ${mail.subject}`,
    text: mail.text, html: mail.html });
  if (!result.sent)
    fail(`send failed via ${provider}: ${result.error || 'unknown'} ` +
      '(check key, EMAIL_FROM domain verification in Resend > Domains)');
  console.log(`sent via ${result.provider} to ${to}` +
    (result.id ? ` (id ${result.id})` : '') +
    ' — check inbox + spam, then Resend > Emails for delivery status.');
})().catch(e => fail(e.message));
