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

/** Sends a one-time code. Without SMTP settings the code is printed in the server console. */
export async function sendCodeEmail(to, code, purpose) {
  const transporter = getTransport();
  if (!transporter) {
    console.log(`[mail:dev] ${purpose} code for ${to}: ${code}  (set SMTP_USER and SMTP_PASS to send real e-mail)`);
    return;
  }
  await transporter.sendMail({
    from: config.smtp.from,
    to,
    subject: SUBJECTS[purpose] ?? 'Your Intertwined code',
    text:
      `${INTRO[purpose] ?? 'Your one-time code:'}\n\n` +
      `    ${code}\n\n` +
      'The code expires in 15 minutes. If you did not ask for it, you can ignore this e-mail.',
  });
}
