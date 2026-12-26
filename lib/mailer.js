// Transactional + lifecycle email transport — provider-ready, honest when
// unconfigured. Templates live in lib/email-templates.js; consent, dedupe
// and scheduling live in lib/email-automation.js. This module only sends.
//
// Launch-week wiring (Alonge's accounts): set EMAIL_PROVIDER=resend,
// RESEND_API_KEY and EMAIL_FROM (verified domain) — or EMAIL_PROVIDER=brevo,
// BREVO_API_KEY and EMAIL_FROM. Optional EMAIL_FROM_NAME (default "Ayanfe").
// Until then sendMail returns {configured:false} and NOTHING is sent or
// faked; flows still work, only the provider keys are missing.
// EMAIL_PROVIDER=test captures mail in `outbox` for the test suite only.
//
// sendMail({ to, subject, text, html, headers }) — headers is an optional
// plain object (e.g. List-Unsubscribe / List-Unsubscribe-Post for
// non-transactional mail, set by lib/email-automation.js). Both providers
// support custom headers: Resend `headers`, Brevo `headers`.
const templates = require('./email-templates');
const outbox = [];

function configured() {
  const p = process.env.EMAIL_PROVIDER;
  if (p === 'resend') return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
  if (p === 'brevo') return !!(process.env.BREVO_API_KEY && process.env.EMAIL_FROM);
  return false;
}
// Display name can never break the From header: strip CR/LF, quotes, angles.
function fromName() {
  const raw = String(process.env.EMAIL_FROM_NAME || 'Ayanfe')
    .replace(/[\r\n"<>]/g, '').trim().slice(0, 60);
  return raw || 'Ayanfe';
}
function fromAddress() { // Resend-style "Name <addr>"
  return `${fromName()} <${process.env.EMAIL_FROM}>`;
}

async function sendMail({ to, subject, text, html, headers }) {
  const p = process.env.EMAIL_PROVIDER;
  if (p === 'test') { outbox.push({ to, subject, text, html, headers: headers || {},
    from: process.env.EMAIL_FROM ? fromAddress() : `${fromName()} <test@ayanfe.local>`,
    resetUrl: (text.match(/https?:\/\/\S+/) || [])[0] || null });
    return { configured: true, sent: true, provider: 'test' }; }
  if (!configured()) {
    console.warn(`[ayanfe] email not configured (EMAIL_PROVIDER=${p || 'unset'}); ` +
      `mail to ${to} NOT sent. Set provider keys — see README.`);
    return { configured: false, sent: false };
  }
  try {
    if (p === 'resend') {
      const r = await fetch('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json' },
        body: JSON.stringify({ from: fromAddress(), to, subject, text, html,
          ...(headers && Object.keys(headers).length ? { headers } : {}) }) });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`resend ${r.status}` +
        (data && data.message ? `: ${String(data.message).slice(0, 200)}` : ''));
      return { configured: true, sent: true, provider: p,
        id: data && data.id ? String(data.id) : null };
    } else { // brevo
      const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sender: { email: process.env.EMAIL_FROM, name: fromName() },
          to: [{ email: to }], subject, textContent: text, htmlContent: html,
          ...(headers && Object.keys(headers).length ? { headers } : {}) }) });
      if (!r.ok) throw new Error(`brevo ${r.status}`);
    }
    return { configured: true, sent: true, provider: p };
  } catch (e) {
    console.error('[ayanfe] email send failed:', e.message);
    return { configured: true, sent: false, error: e.message };
  }
}

async function sendPasswordReset(to, resetUrl) {
  let origin = null;
  try { origin = new URL(resetUrl).origin; } catch {}
  const mail = templates.passwordReset({ origin }, { resetUrl });
  return sendMail({ to, subject: mail.subject, text: mail.text, html: mail.html });
}

module.exports = { sendMail, sendPasswordReset, configured, outbox, fromName };
