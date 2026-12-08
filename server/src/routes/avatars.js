import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import express from 'express';
import { AVATAR_URL_PREFIX, avatarFileName, detectImageType } from '../auth/avatar.js';
import { query } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { rateLimit } from '../rateLimit.js';
import { AVATAR_DIR, removeAvatarFile } from '../uploads.js';

// My profile photo. Mounted at /api/profiles/me/avatar.
//   POST   the image itself as the request body, with  Content-Type: image/jpeg | image/png | image/webp  (5 MB at most)
//   DELETE removes it
const router = Router();
router.use(requireAuth);

const oneAtATime = rateLimit({ windowMs: 60_000, max: 10, keyFn: (req) => req.user.id, message: 'Too many photo uploads. Please wait a minute.' });
const readImage = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' });

async function currentAvatar(userId) {
  return (await query('select avatar_url from profiles where id = $1', [userId])).rows[0]?.avatar_url ?? null;
}

router.post('/', oneAtATime, readImage, asyncHandler(async (req, res) => {
  if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
    throw httpError(415, 'unsupported_media_type', 'Send a JPEG, PNG or WebP image as the request body.');
  }
  const type = detectImageType(req.body); // what the file REALLY is
  if (!type) throw httpError(400, 'invalid_image', 'That file is not a JPEG, PNG or WebP image.');

  const name = avatarFileName(req.user.id, crypto.randomBytes(8).toString('hex'), type);
  await fs.promises.writeFile(path.join(AVATAR_DIR, name), req.body, { flag: 'wx' });

  const previous = await currentAvatar(req.user.id);
  const stored = `${AVATAR_URL_PREFIX}${name}`;
  const { rowCount } = await query('update profiles set avatar_url = $2, updated_at = now() where id = $1', [req.user.id, stored]);
  if (rowCount === 0) {
    await removeAvatarFile(stored);
    throw httpError(404, 'not_found', 'Profile not found.');
  }
  await removeAvatarFile(previous); // the old photo is no longer needed
  res.json({ avatar_url: stored });
}));

router.delete('/', asyncHandler(async (req, res) => {
  const previous = await currentAvatar(req.user.id);
  await query('update profiles set avatar_url = null, updated_at = now() where id = $1', [req.user.id]);
  await removeAvatarFile(previous);
  res.json({ ok: true });
}));

export default router;
