# Intertwined

A social reading app. Flutter app (`lib/`) plus its own API server (`server/`, Node.js + PostgreSQL).

## Run it on your computer

1. **Server** (needs Node.js 18+ and PostgreSQL)
   ```
   cd server
   powershell -ExecutionPolicy Bypass -File .\setup.ps1     # first time: .env, packages, database, tables
   npm start                                                # every time
   ```
   Check it: http://localhost:3000/api/health should show `status: ok`.
   Without a mail account configured, the e-mail codes are printed in the server terminal (lines starting with `[mail]`).

2. **App**
   ```
   flutter pub get
   flutter run -d web-server --web-port 8080
   ```
   Then open http://localhost:8080 in Chrome.

3. **A real phone** on the same Wi-Fi: find the computer's IPv4 address with `ipconfig`, then put it in
   `env.json` (this file is not committed to git):
   ```
   { "API_BASE_URL": "http://<that address>:3000" }
   ```
   and run `flutter run --dart-define-from-file=env.json`.
   Also set `PUBLIC_URL=http://<that address>:3000` in `server\.env` so profile photos load.

## Tests

- Server: `cd server`, then `npm test` (unit tests), and with the server running `npm run smoke`,
  `npm run smoke:books`, `npm run smoke:community`, `npm run smoke:account`.
- App: `flutter analyze` and `flutter test`.

## Before real users

- Serve the API over HTTPS and turn off plain-http in `android/app/src/main/AndroidManifest.xml`
  (`usesCleartextTraffic`).
- Send e-mail through a mail service and set `DEV_EXPOSE_CODES=false` in `server\.env`.
- Keep profile photos in cloud storage (they are in `server/uploads` now).
- Encrypt the 2FA secrets in the database (`users.totp_secret`).
- Use new secrets in `server\.env` and rotate the Google Books key.
