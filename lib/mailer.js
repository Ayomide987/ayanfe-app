// Transactional email — provider-ready, honest when unconfigured.
// Launch-week wiring (Alonge's accounts): set EMAIL_PROVIDER=resend,
// RESEND_API_KEY and EMAIL_FROM (verified domain) — or EMAIL_PROVIDER=brevo,
// BREVO_API_KEY and EMAIL_FROM. Until then sendMail returns
// {configured:false} and NOTHING is sent or faked; the password-reset flow
// still creates expiring tokens so only the provider keys are missing.
// EMAIL_PROVIDER=test captures mail in `outbox` for the test suite only.
const outbox = [];

function configured() {
  const p = process.env.EMAIL_PROVIDER;
  if (p === 'resend') return !!(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
  if (p === 'brevo') return !!(process.env.BREVO_API_KEY && process.env.EMAIL_FROM);
  return false;
}

async function sendMail({ to, subject, text, html }) {
  const p = process.env.EMAIL_PROVIDER;
  if (p === 'test') { outbox.push({ to, subject, text, html,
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
        body: JSON.stringify({ from: process.env.EMAIL_FROM, to, subject, text, html }) });
      if (!r.ok) throw new Error(`resend ${r.status}`);
    } else { // brevo
      const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ sender: { email: process.env.EMAIL_FROM },
          to: [{ email: to }], subject, textContent: text, htmlContent: html }) });
      if (!r.ok) throw new Error(`brevo ${r.status}`);
    }
    return { configured: true, sent: true, provider: p };
  } catch (e) {
    console.error('[ayanfe] email send failed:', e.message);
    return { configured: true, sent: false, error: e.message };
  }
}

const escHtml=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function sendPasswordReset(to, resetUrl) {
  return sendMail({ to, subject: 'Reset your Ayanfe password 💌',
    text: `Someone asked to reset the password for your Ayanfe home.\n\n` +
      `Open this link within 1 hour to choose a new password:\n${resetUrl}\n\n` +
      `If this was not you, ignore this email — nothing changes.`,
    html: `<p>Someone asked to reset the password for your Ayanfe home.</p>` +
      `<p><a href="${escHtml(resetUrl)}">Choose a new password</a> (link expires in 1 hour).</p>` +
      `<p>If this was not you, ignore this email — nothing changes.</p>` });
}

module.exports = { sendMail, sendPasswordReset, configured, outbox };
