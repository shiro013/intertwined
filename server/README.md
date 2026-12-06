# Intertwined API server

Our own backend: **Express (Node.js) + PostgreSQL**. No Supabase, no Firebase.
The Flutter app talks to this server over HTTP; only the server talks to the database.

```
Flutter app  --HTTP/JSON-->  server/ (Express)  --SQL-->  PostgreSQL
                                   |
                                   +--> Google Books API (key stays on the server)
```

## 1. Install (once, on Windows)

1. **Node.js LTS** from https://nodejs.org (version 18 or newer). Check with `node -v`.
2. **PostgreSQL** from https://www.postgresql.org/download/windows/ (the EDB installer).
   Keep port `5432`, and **write down the password** you choose for the `postgres` user.

## 2. Run the server

Open a terminal in the `server` folder:

```
copy .env.example .env
```

Open `.env` and set:

- `DATABASE_URL` - replace `YOUR_PASSWORD` with your PostgreSQL password.
- `JWT_SECRET` - paste a long random text. Generate one with:
  `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
- `DEV_EXPOSE_CODES=true` - only while testing (see "Testing").

Then:

```
npm install
npm run db:create     # creates the "intertwined" database (skips if it exists)
npm run db:init       # creates all tables, indexes and triggers (safe to repeat)
npm run dev           # starts the API on http://localhost:3000
```

Open http://localhost:3000/api/health. You should see `{"status":"ok","database":"intertwined",...}`.

### E-mail codes

While `SMTP_USER` is empty, the 6-digit codes are **printed in the server console** (lines starting with
`[mail:dev]`), which is all you need for development. To send real e-mail, fill `SMTP_USER` and `SMTP_PASS`
(for Gmail use an "App password").

## 3. Testing

```
npm test          # unit tests (tokens, password hashing, validation, rate limiting) - no database needed
npm run smoke     # 39 end-to-end checks against the running server (needs DEV_EXPOSE_CODES=true)
```

`npm run smoke` creates a throw-away account named `smoke_...`. The last line it prints shows the SQL to delete it.

## 4. API (step 2)

All bodies are JSON. Errors always look like `{ "error": "<code>", "message": "<text>" }`.
Protected endpoints need the header `Authorization: Bearer <access_token>`.

| Method and path | Needs login | What it does |
| --- | --- | --- |
| `POST /api/auth/register` | no | `{email, username, password}` creates the account and e-mails a 6-digit code |
| `POST /api/auth/verify-email` | no | `{email, code}` verifies the account and returns the tokens |
| `POST /api/auth/resend-code` | no | `{email}` sends a new sign-up code |
| `POST /api/auth/login` | no | `{identifier, password}` (identifier = username or e-mail) returns the tokens |
| `POST /api/auth/refresh` | no | `{refresh_token}` returns new tokens (the old refresh token is used up) |
| `POST /api/auth/logout` | no | `{refresh_token}` ends that session |
| `GET /api/auth/me` | yes | the account and its profile |
| `GET /api/auth/username-available?username=` | no | `{valid, available}` |
| `POST /api/auth/forgot-password` | no | `{email}` sends a reset code (same answer for unknown e-mails) |
| `POST /api/auth/verify-reset-code` | no | `{email, code}` returns a short-lived `reset_token` |
| `POST /api/auth/reset-password` | no | `{reset_token, new_password}` sets the password and signs out every device |
| `POST /api/auth/change-password/start` | yes | `{current_password}` checks it and e-mails a code |
| `POST /api/auth/change-password/finish` | yes | `{code, new_password}` changes it and returns a fresh session |
| `GET /api/profiles/me` | yes | your profile |
| `PATCH /api/profiles/me` | yes | `{full_name, bio, favorite_genres, favorite_authors, onboarding_completed}` (any subset) |
| `GET /api/profiles/:id` | yes | another reader's public profile |

Error codes you will see: `validation_error`, `weak_password`, `username_taken`, `email_taken`, `invalid_credentials`,
`email_not_verified`, `invalid_code`, `code_expired`, `too_many_attempts`, `rate_limited`, `unauthorized`,
`invalid_refresh_token`, `invalid_token`, `email_failed`.

### Security notes (for the report)

- Passwords are stored only as **scrypt** hashes (salted, memory-hard); e-mail codes and refresh tokens are stored only as hashes.
- Login tokens are signed JWTs (HS256) valid for 15 minutes; a refresh token lasts 30 days and is replaced every time it is used.
  Using an old refresh token again signs the user out everywhere.
- 5 wrong passwords lock that account + address for 15 minutes; code requests and general traffic are rate limited.
- Sign-ups that never enter their code are deleted after 24 hours, which frees the username.

## 5. Roadmap

- [x] **Step 1** - schema, server skeleton, health check
- [x] **Step 2** - register, e-mail code, login, sessions, forgotten/changed password, profile
- [ ] **Step 2b** - Flutter: new API client, auth and profile repositories
- [ ] **Step 3** - books (Google Books proxy + cache), reviews, library, quotes, bookmarks
- [ ] **Step 4** - clubs, discussions, comments, likes, follows, feed, notifications
- [ ] **Step 5** - avatars, delete account, 2FA + recovery codes
- [ ] **Step 6** - remove Supabase from the Flutter app, update README and report

## 6. Folder layout

```
server/
  db/schema.sql          the whole database design (tables, indexes, triggers, delete function)
  scripts/               create-db.js, init-db.js, smoke-auth.js
  src/index.js           the Express app
  src/config.js          reads .env
  src/db.js              PostgreSQL connection pool + transaction helper
  src/errors.js          HttpError and the async wrapper
  src/validate.js        input rules (same as the Flutter app)
  src/rateLimit.js       request limits and the failed-login lock
  src/mail.js            sends the one-time codes
  src/maintenance.js     hourly clean-up of unverified sign-ups and old tokens
  src/auth/              jwt, password hashing, codes, sessions, account loading
  src/middleware/auth.js "is this request signed in?"
  src/routes/            auth.js, profiles.js
  test/                  unit tests
```

## 7. What to hand in

The `server/` source code, `db/schema.sql`, this README (with the API table above), and a screenshot of `npm test` and `npm run smoke` passing.
