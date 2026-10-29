# Intertwined

Social reading app (Flutter, MVVM + Provider, Supabase, Google Books API).

## Requirements

- Flutter stable with Dart >= 3.8 (the authors built with Flutter 3.47.5 / Dart 3.13.4;
  `flutter upgrade` if `pub get` complains about the SDK version).
- Android builds: JDK 17+, Android SDK (the Gradle files use AGP 9.1, Gradle 9.3, Kotlin 2.4).
- A clean checkout: do NOT copy `.dart_tool/`, `build/`, `android/.gradle/` or
  `android/local.properties` between machines (they contain paths of the original PC).

If the app will not start after unzipping/cloning:

```
flutter clean
flutter pub get
flutter doctor -v
flutter run --dart-define-from-file=env.json
```

and send the first red error line together with `flutter --version`.

## Run

1. `flutter pub get`
2. Copy `env.json.example` to `env.json` and put your own Google Books key in it
   (`env.json` is git-ignored, never commit it).
3. `flutter run --dart-define-from-file=env.json`
   - VS Code: use the launch configs in `.vscode/launch.json`.
   - Phone frame (DevicePreview) is on by default on web only; force it with
     `--dart-define=DEVICE_PREVIEW=true` or turn it off with `=false`.
4. Checks: `flutter analyze` and `flutter test`.

Release build for Android: `flutter build apk --dart-define-from-file=env.json`.

## Database (Supabase)

Run in the Supabase SQL Editor, in this order. Earlier scripts (01-09) are kept by
the team outside this repo; add them to `sql/` so the database can be rebuilt.

| Script | Purpose |
| --- | --- |
| `sql/00_diagnostics.sql` | Read-only checks: triggers, RLS, indexes, functions, bucket |
| `sql/10_integrity.sql` | Optional: guards that mostly exist already (skips what exists, never deletes) |
| `sql/12_cleanup_unverified_signups.sql` | Deletes sign-ups never confirmed by email (24 h); preview first |
| `sql/13_strict_username_on_signup.sql` | A taken username fails sign-up instead of being silently renamed |
| `sql/14_top_rated_books.sql` | Optional: top-rated books computed in the database (app falls back if absent) |
| `sql/15_mfa_recovery_codes.sql` | Two-factor recovery codes (new tables + 3 functions, additive) |

Also required on the server: Auth "Confirm email" on, TOTP enabled, Storage bucket
`avatars`, and the Edge Function `login-with-username` (Verify JWT off).

## App tabs

Home (search, categories, trending, books) | Activity (community feed, paginated) |
Community (clubs) | Library | Profile (with the notification badge).

## Structure

`lib/presentation` (screens, view models, widgets) -> `lib/domain` (entities,
repository interfaces) -> `lib/data` (Supabase / Google Books implementations).
