// Optional email. Does nothing unless SMTP_HOST is set. nodemailer is loaded only when needed.
let transport = null;
const enabled = () => Boolean(process.env.SMTP_HOST);

function getTransport() {
  if (!transport) {
    const nodemailer = require('nodemailer');
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      pool: false,
    });
  }
  return transport;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

// lines: array of plain-text paragraphs. button: { text, url } (optional)
async function send(to, subject, lines, button) {
  if (!enabled() || !to) return false;
  const html =
    `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1C1917;max-width:520px">` +
    `<p style="color:#C62828;font-weight:bold;font-size:16px">Chakra Crackers</p>` +
    lines.map((l) => `<p>${esc(l)}</p>`).join('') +
    (button ? `<p><a href="${esc(button.url)}" style="background:#EA5A2A;color:#fff;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:bold">${esc(button.text)}</a></p>` : '') +
    `</div>`;
  try {
    await getTransport().sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      text: lines.join('\n\n') + (button ? `\n\n${button.text}: ${button.url}` : ''),
      html,
    });
    return true;
  } catch (e) {
    console.error('Email failed:', e.message);
    return false;
  }
}

module.exports = { enabled, send };
