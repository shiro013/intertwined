import { Router } from 'express';
import { query } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { isUuid } from '../validate.js';
import { escapeLike } from '../community/rules.js';
import { userSummaryJson } from '../community/shape.js';

const router = Router();
router.use(requireAuth);

const PERSON = 'p.id, p.username, p.full_name, p.avatar_url, p.bio';

function requireUserId(value) {
  if (!isUuid(value)) throw httpError(404, 'not_found', 'Reader not found.');
  return value;
}
async function requireProfile(id) {
  const { rowCount } = await query('select 1 from profiles where id = $1', [id]);
  if (rowCount === 0) throw httpError(404, 'not_found', 'Reader not found.');
}

// Find other readers by username or full name (2+ letters, me excluded, at most 30).
router.get('/search', asyncHandler(async (req, res) => {
  const term = String(req.query.q ?? '').trim();
  if (term.length < 2) return res.json([]);
  if (term.length > 60) throw httpError(400, 'validation_error', 'The search text is too long.');
  const { rows } = await query(
    `select ${PERSON} from profiles p
      where p.id <> $1 and (p.username ilike $2 escape '\\' or p.full_name ilike $2 escape '\\')
      order by lower(p.username) limit 30`,
    [req.user.id, `%${escapeLike(term)}%`],
  );
  res.json(rows.map(userSummaryJson));
}));

// The numbers on a profile.
router.get('/:id/stats', asyncHandler(async (req, res) => {
  const id = requireUserId(req.params.id);
  await requireProfile(id);
  const { rows } = await query(
    `select
       (select count(*)::int from reading_status where user_id = $1 and status = 'Finished') as books_read,
       (select count(*)::int from reviews        where user_id = $1)                         as books_rated,
       (select count(*)::int from quotes         where user_id = $1)                         as quotes_saved,
       (select count(*)::int from group_members  where user_id = $1)                         as clubs_joined,
       (select count(*)::int from follows        where following_id = $1)                    as followers,
       (select count(*)::int from follows        where follower_id = $1)                     as following`,
    [id],
  );
  res.json(rows[0]);
}));

// People who follow this reader / people this reader follows.
router.get('/:id/followers', asyncHandler(async (req, res) => {
  const id = requireUserId(req.params.id);
  const { rows } = await query(
    `select ${PERSON} from follows f join profiles p on p.id = f.follower_id
      where f.following_id = $1 order by f.created_at desc limit 200`,
    [id],
  );
  res.json(rows.map(userSummaryJson));
}));

router.get('/:id/following', asyncHandler(async (req, res) => {
  const id = requireUserId(req.params.id);
  const { rows } = await query(
    `select ${PERSON} from follows f join profiles p on p.id = f.following_id
      where f.follower_id = $1 order by f.created_at desc limit 200`,
    [id],
  );
  res.json(rows.map(userSummaryJson));
}));

// Do I follow them, and do they follow me ("Follow back" / "Friends" buttons).
router.get('/:id/follow-status', asyncHandler(async (req, res) => {
  const id = requireUserId(req.params.id);
  const { rows } = await query(
    `select exists (select 1 from follows where follower_id = $1 and following_id = $2) as following,
            exists (select 1 from follows where follower_id = $2 and following_id = $1) as follows_me`,
    [req.user.id, id],
  );
  res.json(rows[0]);
}));

// Follow (safe to repeat). The other reader gets a notification (trigger) the first time.
router.put('/:id/follow', asyncHandler(async (req, res) => {
  const id = requireUserId(req.params.id);
  if (id === req.user.id) throw httpError(400, 'validation_error', 'You cannot follow yourself.');
  await requireProfile(id);
  await query('insert into follows (follower_id, following_id) values ($1, $2) on conflict do nothing', [req.user.id, id]);
  res.json({ ok: true });
}));

router.delete('/:id/follow', asyncHandler(async (req, res) => {
  const id = requireUserId(req.params.id);
  await query('delete from follows where follower_id = $1 and following_id = $2', [req.user.id, id]);
  res.json({ ok: true });
}));

export default router;
