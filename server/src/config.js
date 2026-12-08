import 'dotenv/config';

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name}. Copy server/.env.example to server/.env and fill it in.`);
  }
  return value;
}

const jwtSecret = required('JWT_SECRET');
if (jwtSecret.length < 32) {
  throw new Error(
    'JWT_SECRET must be at least 32 characters. Generate one with: ' +
      "node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\"",
  );
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: required('DATABASE_URL'),
  jwtSecret,
  smtp: {
    host: process.env.SMTP_HOST ?? 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT ?? 587),
    user: process.env.SMTP_USER ?? '',
    pass: process.env.SMTP_PASS ?? '',
    from: process.env.MAIL_FROM ?? 'Intertwined <no-reply@intertwined.local>',
  },
  // Local testing only: also return one-time codes in the API response so the smoke test
  // can run without reading e-mail. Must stay "false" anywhere real users sign up.
  devExposeCodes: process.env.DEV_EXPOSE_CODES === 'true',
  googleBooksKey: process.env.GOOGLE_BOOKS_API_KEY ?? '',
  // Address that the app uses to reach this server (photo links are built from it).
  // Leave empty to use the address of each request. Example for a phone: http://192.168.1.20:3000
  publicUrl: (process.env.PUBLIC_URL ?? '').replace(/\/+$/, ''),
};
