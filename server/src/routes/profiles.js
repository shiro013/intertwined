import { Router } from 'express';
import { loadAccount, PROFILE_COLUMNS } from '../auth/account.js';
import { query } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { cleanStringList, isUuid } from '../validate.js';

const router = Router();
router.use(requireAuth);

router.get('/me', asyncHandler(async (req, res) => {
  const account = await loadAccount(req.user.id);
  if (!account) throw httpError(401, 'unauthorized', 'Please sign in again.');
  res.json(account.profile);
}));

// Edit profile / reading preferences. Only the fields that are sent are changed.
router.patch('/me', asyncHandler(async (req, res) => {
  const body = req.body ?? {};
  const sets = [];
  const values = [req.user.id];
  const add = (column, value) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };

  if ('full_name' in body) {
    const v = body.full_name == null ? null : String(body.full_name).trim();
    if (v && v.length > 60) throw httpError(400, 'validation_error', 'Name is too long (60 characters at most).');
    add('full_name', v || null);
  }
  if ('bio' in body) {
    const v = body.bio == null ? null : String(body.bio).trim();
    if (v && v.length > 300) throw httpError(400, 'validation_error', 'Bio is too long (300 characters at most).');
    add('bio', v || null);
  }
  for (const column of ['favorite_genres', 'favorite_authors']) {
    if (column in body) {
      const list = cleanStringList(body[column]);
      if (list === null) throw httpError(400, 'validation_error', `Invalid ${column.replace('_', ' ')}.`);
      add(column, list);
    }
  }
  if ('onboarding_completed' in body) {
    if (typeof body.onboarding_completed !== 'boolean') {
      throw httpError(400, 'validation_error', 'onboarding_completed must be true or false.');
    }
    add('onboarding_completed', body.onboarding_completed);
  }
  if (sets.length === 0) throw httpError(400, 'validation_error', 'Nothing to update.');

  const { rows } = await query(
    `update profiles set ${sets.join(', ')}, updated_at = now() where id = $1 returning ${PROFILE_COLUMNS}`,
    values,
  );
  if (!rows[0]) throw httpError(404, 'not_found', 'Profile not found.');
  res.json(rows[0]);
}));

// Another reader's public profile.
router.get('/:id', asyncHandler(async (req, res) => {
  if (!isUuid(req.params.id)) throw httpError(404, 'not_found', 'Profile not found.');
  const { rows } = await query(
    `select id, username, full_name, bio, avatar_url, favorite_genres, favorite_authors, created_at
       from profiles where id = $1`,
    [req.params.id],
  );
  if (!rows[0]) throw httpError(404, 'not_found', 'Profile not found.');
  res.json(rows[0]);
}));

export default router;
