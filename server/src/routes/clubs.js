import { Router } from 'express';
import { query, transaction } from '../db.js';
import { asyncHandler, httpError } from '../errors.js';
import { requireAuth } from '../middleware/auth.js';
import { isUuid } from '../validate.js';
import { cleanClubName, cleanText } from '../community/rules.js';
import { CLUB_SELECT, discussionSelect } from '../community/sql.js';
import { clubJson, discussionJson } from '../community/shape.js';

const router = Router();
router.use(requireAuth);

const NAME_TAKEN = 'A club with this name already exists. Please choose another name.';

async function loadClub(id) {
  const { rows } = await query(`${CLUB_SELECT} where g.id = $1`, [id]);
  return rows[0] ? clubJson(rows[0]) : null;
}
async function clubForBook(bookUuid) {
  const { rows } = await query(`${CLUB_SELECT} where g.book_id = $1 order by g.created_at asc limit 1`, [bookUuid]);
  return rows[0] ? clubJson(rows[0]) : null;
}
function requireUuid(value, what = 'id') {
  if (!isUuid(value)) throw httpError(404, 'not_found', `That ${what} was not found.`);
  return value;
}

// All clubs, the busiest first.
router.get('/', asyncHandler(async (_req, res) => {
  const { rows } = await query(`${CLUB_SELECT} order by member_count desc, g.created_at desc`);
  res.json(rows.map(clubJson));
}));

// Ids of the clubs a reader has joined (default: me).
router.get('/joined', asyncHandler(async (req, res) => {
  const userId = req.query.user_id ? String(req.query.user_id) : req.user.id;
  if (!isUuid(userId)) throw httpError(400, 'validation_error', 'That user id is not valid.');
  const { rows } = await query('select group_id from group_members where user_id = $1', [userId]);
  res.json(rows.map((r) => r.group_id));
}));

// The club of one book (404 when it has none yet).
router.get('/by-book/:bookId', asyncHandler(async (req, res) => {
  const club = await clubForBook(requireUuid(req.params.bookId, 'book'));
  if (!club) throw httpError(404, 'not_found', 'This book has no club yet.');
  res.json(club);
}));

// Open the club of a book, creating it when it does not exist (the creator becomes its admin).
router.post('/by-book', asyncHandler(async (req, res) => {
  const bookId = req.body?.book_id;
  if (!isUuid(bookId)) throw httpError(400, 'validation_error', 'book_id must be the uuid of a saved book.');
  const book = (await query('select title from books where id = $1', [bookId])).rows[0];
  if (!book) throw httpError(404, 'not_found', 'Book not found.');

  const existing = await clubForBook(bookId);
  if (existing) return res.json(existing);

  const newId = await transaction(async (db) => {
    const { rows } = await db.query(
      `insert into groups (name, description, book_id, created_by)
       values ($1, $2, $3, $4)
       on conflict (book_id) where book_id is not null do nothing
       returning id`,
      [`${book.title} Club`, `Talk about "${book.title}" with fellow readers.`, bookId, req.user.id],
    );
    if (!rows[0]) return null; // somebody else created it a moment ago
    await db.query("insert into group_members (group_id, user_id, role) values ($1, $2, 'admin')", [rows[0].id, req.user.id]);
    return rows[0].id;
  });
  if (newId) return res.status(201).json(await loadClub(newId));
  res.json(await clubForBook(bookId));
}));

// A topic club (no book). Names are unique, capitals ignored.
router.post('/', asyncHandler(async (req, res) => {
  const name = cleanClubName(req.body?.name);
  if (!name) throw httpError(400, 'validation_error', 'The club name must have 2 to 80 characters.');
  const description = req.body?.description == null ? '' : cleanText(String(req.body.description), { min: 0, max: 1000 });
  if (description === null) throw httpError(400, 'validation_error', 'The description is too long (1000 characters at most).');

  let newId;
  try {
    newId = await transaction(async (db) => {
      const taken = await db.query('select 1 from groups where lower(name) = lower($1) limit 1', [name]);
      if (taken.rowCount > 0) throw httpError(409, 'club_name_taken', NAME_TAKEN);
      const { rows } = await db.query(
        'insert into groups (name, description, created_by) values ($1, $2, $3) returning id',
        [name, description, req.user.id],
      );
      await db.query("insert into group_members (group_id, user_id, role) values ($1, $2, 'admin')", [rows[0].id, req.user.id]);
      return rows[0].id;
    });
  } catch (err) {
    // two people choosing the same name at the same moment: the unique index stops the second one
    if (err.code === '23505') throw httpError(409, 'club_name_taken', NAME_TAKEN);
    throw err;
  }
  res.status(201).json(await loadClub(newId));
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const club = await loadClub(requireUuid(req.params.id, 'club'));
  if (!club) throw httpError(404, 'not_found', 'Club not found.');
  res.json(club);
}));

// Join (safe to repeat).
router.post('/:id/join', asyncHandler(async (req, res) => {
  const club = await loadClub(requireUuid(req.params.id, 'club'));
  if (!club) throw httpError(404, 'not_found', 'Club not found.');
  await query(
    "insert into group_members (group_id, user_id, role) values ($1, $2, 'member') on conflict do nothing",
    [club.id, req.user.id],
  );
  res.json(await loadClub(club.id));
}));

router.delete('/:id/join', asyncHandler(async (req, res) => {
  requireUuid(req.params.id, 'club');
  await query('delete from group_members where group_id = $1 and user_id = $2', [req.params.id, req.user.id]);
  res.json({ ok: true });
}));

router.get('/:id/discussions', asyncHandler(async (req, res) => {
  requireUuid(req.params.id, 'club');
  const { rows } = await query(
    `${discussionSelect(2)} where d.group_id = $1 order by d.created_at desc`,
    [req.params.id, req.user.id],
  );
  res.json(rows.map(discussionJson));
}));

// Only members can post. Members of the club get a notification (database trigger).
router.post('/:id/discussions', asyncHandler(async (req, res) => {
  const club = await loadClub(requireUuid(req.params.id, 'club'));
  if (!club) throw httpError(404, 'not_found', 'Club not found.');
  const content = cleanText(req.body?.content, { min: 1, max: 5000 });
  if (!content) throw httpError(400, 'validation_error', 'Write something (up to 5000 characters).');
  const member = await query('select 1 from group_members where group_id = $1 and user_id = $2', [club.id, req.user.id]);
  if (member.rowCount === 0) throw httpError(403, 'not_a_member', 'Join this club to post in it.');
  const { rows } = await query(
    'insert into discussions (group_id, user_id, content) values ($1, $2, $3) returning id',
    [club.id, req.user.id, content],
  );
  res.status(201).json({ id: rows[0].id });
}));

export default router;
