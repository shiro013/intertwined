import nodemailer from 'nodemailer';
import { config } from './config.js';

let transport;
function getTransport() {
  if (transport !== undefined) return transport;
  const { host, port, user, pass } = config.smtp;
  transport = user && pass
    ? nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } })
    : null;
  return transport;
}

const SUBJECTS = {
  signup: 'Your Intertwined verification code',
  reset_password: 'Your Intertwined security code',
};

const INTRO = {
  signup: 'Use this code to verify your e-mail address and finish creating your account.',
  reset_password: 'Use this code to continue changing your password.',
};

/** "Intertwined <no-reply@example.com>" -> { name, email }. A plain address works too. */
export function parseFrom(from) {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from ?? '');
  if (match) return { name: match[1].trim() || 'Intertwined', email: match[2].trim() };
  return { name: 'Intertwined', email: String(from ?? '').trim() };
}

/** Brevo's e-mail API works over HTTPS (port 443), so hosts that block SMTP ports still allow it. */
async function sendViaBrevo({ to, subject, text }) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': config.brevoApiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sender: parseFrom(config.smtp.from), to: [{ email: to }], subject, textContent: text }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Brevo answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

/** Sends a one-time code. Order: Brevo (BREVO_API_KEY), then SMTP, else the code is printed in the console. */
export async function sendCodeEmail(to, code, purpose) {
  const subject = SUBJECTS[purpose] ?? 'Your Intertwined code';
  const text =
    `${INTRO[purpose] ?? 'Your one-time code:'}\n\n` +
    `    ${code}\n\n` +
    'The code expires in 15 minutes. If you did not ask for it, you can ignore this e-mail.';
  if (config.brevoApiKey) return sendViaBrevo({ to, subject, text });
  const transporter = getTransport();
  if (!transporter) {
    console.log(`[mail:dev] ${purpose} code for ${to}: ${code}  (set SMTP_USER and SMTP_PASS to send real e-mail)`);
    return;
  }
  await transporter.sendMail({ from: config.smtp.from, to, subject, text });
}
