import cors from 'cors';
import express from 'express';
import { absolutizeAvatars } from './auth/avatar.js';
import { config } from './config.js';
import { query } from './db.js';
import { HttpError } from './errors.js';
import { startMaintenance } from './maintenance.js';
import accountRoutes from './routes/account.js';
import authRoutes from './routes/auth.js';
import avatarRoutes from './routes/avatars.js';
import bookRoutes, { libraryRouter } from './routes/books.js';
import clubRoutes from './routes/clubs.js';
import discussionRoutes from './routes/discussions.js';
import feedRoutes from './routes/feed.js';
import likeRoutes from './routes/likes.js';
import mfaRoutes from './routes/mfa.js';
import notificationRoutes from './routes/notifications.js';
import userRoutes from './routes/users.js';
import profileRoutes from './routes/profiles.js';
import quoteRoutes from './routes/quotes.js';
import { UPLOAD_ROOT, ensureUploadDirs } from './uploads.js';

const app = express();
// Behind a hosting platform's proxy the real client address and protocol arrive in X-Forwarded-*
// headers. Trusting them makes rate limits work per user (not per proxy) and keeps photo links on https.
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Photos are stored as "/uploads/avatars/..." in the database. Every answer gets the full address
// in front (PUBLIC_URL, or the address the app used to reach us), so the app can show them.
app.use((req, res, next) => {
  const base = config.publicUrl || `${req.protocol}://${req.get('host')}`;
  const send = res.json.bind(res);
  res.json = (body) => send(absolutizeAvatars(body, base));
  next();
});

ensureUploadDirs();
app.use(
  '/uploads',
  express.static(UPLOAD_ROOT, {
    index: false,
    dotfiles: 'deny',
    maxAge: '30d', // every upload has a new file name, so old copies in caches never show the wrong photo
    immutable: true,
    setHeaders: (res) => res.set('X-Content-Type-Options', 'nosniff'),
  }),
);

// Is the server up, and can it reach PostgreSQL?
app.get('/api/health', async (_req, res) => {
  try {
    const { rows } = await query('select now() as time, current_database() as db');
    res.json({ status: 'ok', database: rows[0].db, time: rows[0].time });
  } catch (err) {
    res.status(503).json({ status: 'error', message: `Database unreachable: ${err.message}` });
  }
});

app.use('/api/auth/mfa', mfaRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/account', accountRoutes);
app.use('/api/profiles/me/avatar', avatarRoutes); // before /api/profiles
app.use('/api/profiles', profileRoutes);
app.use('/api/books', bookRoutes);
app.use('/api/library', libraryRouter);
app.use('/api/quotes', quoteRoutes);
app.use('/api/clubs', clubRoutes);
app.use('/api/discussions', discussionRoutes);
app.use('/api/likes', likeRoutes);
app.use('/api/feed', feedRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/users', userRoutes);

app.use((_req, res) => res.status(404).json({ error: 'not_found', message: 'Not found' }));

// Every error leaves the server in the same JSON shape: { error: <code>, message: <text> }.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.code, message: err.message, ...err.extra });
  }
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'file_too_large', message: 'That upload is too large. Photos can be 5 MB at most.' });
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'invalid_json', message: 'The request body is not valid JSON.' });
  }
  console.error('[server] unhandled error:', err);
  res.status(500).json({ error: 'server_error', message: 'Something went wrong. Please try again.' });
});

app.listen(config.port, () => {
  console.log(`Intertwined API listening on port ${config.port}`);
  if (config.devExposeCodes) {
    console.log('[warning] DEV_EXPOSE_CODES=true: one-time codes are returned in API responses. Local testing only.');
  }
  if (config.brevoApiKey) {
    console.log('[mail] Sending e-mail through the Brevo API.');
  } else if (!config.smtp.user) {
    console.log('[mail] No e-mail provider configured: verification codes are printed in this console.');
    if (process.env.NODE_ENV === 'production') {
      console.log('[warning] Production without e-mail: nobody can receive a verification code. Set BREVO_API_KEY (or SMTP_USER and SMTP_PASS).');
    }
  }
  if (process.env.NODE_ENV === 'production' && !config.publicUrl && !config.trustProxy) {
    console.log('[warning] Set PUBLIC_URL (https address of this server) so photo links are correct.');
  }
});
startMaintenance();
