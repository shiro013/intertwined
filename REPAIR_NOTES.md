# Repair notes

Apply: unzip this overlay on top of the project root (it only contains changed / new files).
Then DELETE by hand: `lib/launch.json` and `test/widget_test.dart`.

## Phase A - build blockers
- `android/app/src/main/AndroidManifest.xml`: added INTERNET permission (release builds had no network).
- `test/widget_test.dart` removed (default counter test that could not pass). Replaced by `test/book_category_test.dart` and `test/notification_type_test.dart`.
- `lib/launch.json` removed (it held the Google Books key and was tracked by git). New key-free `.vscode/launch.json` uses `--dart-define-from-file=env.json`. Added `env.json.example`; `.gitignore` now also ignores `.claude/settings.local.json`.

## Phase A2 - why the app would not start (pubspec / SDK)
- `pubspec.yaml`: `sdk: ^3.13.4` (generated from the author's Flutter 3.47.5) refused every older Flutter with "version solving failed". Lowered to `^3.8.0`, the real floor of the code (null-aware map elements, `flutter_lints 6`).
- `book_detail_view_model.dart`, `community_view_model.dart`: used *private named parameters* (`required this._bookRepository`), a Dart 3.12+ feature that fails to compile on older Dart. Rewritten as normal constructors; call sites in `main.dart` are unchanged.
- `main.dart`: removed `MaterialApp(useInheritedMediaQuery: true)`, deprecated and no longer needed.
- The zip also carried machine-specific files (`android/local.properties` with `C:\src\flutter`, `.dart_tool/`, `build/`, `android/.gradle/`). Delete them and run `flutter clean && flutter pub get` (see README).
- Not changed: Android Gradle versions (AGP 9.1 / Gradle 9.3 / Kotlin 2.4) come from the Flutter 3.47 template; they need JDK 17+ and a recent Flutter.

## Batch 7 - likes table migration
- The team replaced the polymorphic `likes` table (user_id, target_id, target_type) with a typed one (quote_id, review_id, discussion_id, exactly one set; partial unique indexes). The app still used the old columns, so every like failed with 400 (column likes.target_id does not exist).
- `likes_helper.dart` (reads) and `community_repository_impl.dart` (`setLike`) now use `likeColumnFor(type)` from `core/utils/like_target.dart`. Liking is a plain insert that treats unique_violation (23505) as "already liked" (upsert cannot use the new partial indexes); unliking deletes by user_id + the target column.
- Also fixed: a 23 px layout overflow in the category/rating row of `book_card.dart` (category label is now Flexible and ellipsized).
- Console lines "blocked by CORS policy ... books.google.com" are expected on Flutter web: `SafeNetworkImage` retries through an HTML image element and the covers do display.
- Database follow-ups (see chat): the migration dropped the table's RESTRICTIVE policy `require_aal2_when_mfa_enrolled`, so it must be re-created on `likes`; and any function or view that still mentions `target_id` / `target_type` (for example `delete_my_account`) must be updated.
- Test: `like_target_test.dart`.
- `sql/16_delete_account_new_likes.sql`: `delete_my_account()` still deleted likes by the old `target_id` / `target_type` columns, so account deletion would have failed. Step 1 now deletes only the user's own likes (likes on their quotes, reviews and discussions go away through the new ON DELETE CASCADE foreign keys) and the function also clears the 2FA recovery-code tables. Everything else is unchanged.

## Batch 6 - follow relationship on profiles
- The button on a public profile now reflects both directions: nobody follows = **Follow**; they follow you but you do not follow them = **Follow back**; you follow them only = **Following**; you follow each other = **Friends**. Tapping Following or Friends unfollows, as Following did before.
- Needs no database change (the `follows` table is already readable). New query `followsMe` in `follow_repository_impl.dart`; if it fails, the profile still loads and shows Follow. Tapping "X started following you" in notifications opens a profile that now says Follow back.
- Test: `follow_relation_test.dart` (the four combinations).

## Batch 5 - genre chips on Home
- Problem: tapping a genre only filtered the ~20 recommended books already on screen, so genres showed a few books or none at all.
- Fix: with no search active, a genre chip now fetches that genre from Google Books (`getBooksByCategory`): up to 40 books for Fiction, Fantasy, Mystery, Biography, Philosophy; Non-Fiction (History, Science, Business, Self-Help) and Textbook (Education + "textbook" titles) mix several sources. Results are cached per genre until pull-to-refresh; a skeleton shows while loading and a message + Retry shows on failure.
- While a search is active, a chip still filters the search results in place. Clearing the search resets the chip to All.
- Paging: Google Books returns at most 40 books per request, but `startIndex` reads further pages. A genre now keeps loading as you scroll near the bottom of the grid (infinite scroll, spinner or Retry at the end). Duplicates are skipped, and it stops when a page adds no new books or after 25 pages (about 1,000 books) per genre.
- Quota: the default Books API quota is commonly reported as about 1,000 requests per day per Google project (check the real number under Google Cloud > APIs & Services > Books API > Quotas; an increase can be requested). Each page costs 1 request (2-4 for Non-Fiction and Textbook). Pages are cached for 10 minutes. For a large user base, the next step is a shared server-side cache (Supabase table + Edge Function) so all users reuse the same Google responses.
- Robustness: if a genre's `subject:` search returns nothing, the app falls back to a plain keyword search for that genre (and remembers it), so a chip is never empty just because Google does not know the subject name. Single-word subjects are now unquoted (`subject:fantasy`).
- Diagnostics: every Google request prints one line in the console: `[BOOK REPO] q="..." start=N -> X items, Y kept, totalItems=Z`. If a genre is still empty, send those lines.
- Empty genre now also shows a Retry button.
- Optional `sql/14` is NOT required for this.

## Batch 4 - 2FA recovery codes
- Problem: losing the phone with the authenticator app locked the account for good. Now each 2FA setup creates 10 single-use recovery codes (`sql/15_mfa_recovery_codes.sql`).
- Codes are random (10 characters, 50 bits), stored only as bcrypt hashes in tables the app cannot read; the plain codes are shown once. Wrong codes are rate-limited (5 misses = 15 minutes locked).
- Supabase cannot skip a TOTP check, so a valid recovery code turns 2FA OFF for that account (the factor is removed); the user can switch it on again and gets new codes.
- App: "Lost your phone? Use a recovery code" on the login 2FA screen and on the 2FA steps of forgot-password and change-password (`mfa_code_step.dart`, shared). After enabling 2FA the codes screen appears (copy all, "I have saved these codes", cannot leave before Done). Settings show "N of 10 recovery codes left" and "Generate new codes" (old ones stop working).
- Without `sql/15` the app still works: enabling 2FA reports that codes could not be created, and the settings screen offers "Create recovery codes".
- Test: `recovery_code_test.dart` (code format helper only; the rest is checked by hand in the app).
- Not verified here (no Postgres / Flutter): the SQL itself (especially deleting from `auth.mfa_factors` as the function owner) and the session refresh after a recovery code. Test with a throwaway account first.

## Batch 3 - Community Activity page and pagination
- **New "Activity" tab** (second tab, `activity_screen.dart`): the community feed moved off Home, so Home is now only search, categories, trending and the book list. The tab loads when it is first opened and refreshes quietly when the data is over a minute old or something was shared (`feed_view_model.dart`).
- **Feed pagination**: 15 items per page, next page loads automatically near the bottom (cursor on `created_at`, both feed activities and club discussions); a failed page shows Retry without losing what is on screen; pull-down refreshes.
- **Notification pagination**: 20 per page with the same behavior. The unread badge now comes from a server count (up to 100, shown as 99+), not from the loaded list. The 60-second background check keeps older pages the user already loaded.
- `HomeViewModel` no longer loads or owns the feed; sharing a quote or posting a review tells the Activity page to refresh next time (`onFeedChanged`).
- Removed `FeedRepository.fetchFeed`'s fixed 40 limit; it is now `fetchFeed({limit, before})`; `NotificationRepository` gained `getUnreadCount` and a paged `getNotifications`.

## Batch 1 - speed and reliability
- Home: recommendations, trending and feed now load **in parallel**, each with its own loading state, timeout (25 s / 15 s), error message and Retry button. The full-page skeleton is gone; sections appear as they arrive. (`home_view_model.dart`, `home_screen.dart`)
- Feed: the independent queries (my clubs + my follows; activities + club discussions) run in parallel (`feed_repository_impl.dart`).
- Timeouts (15 s) on every Google Books request and on the password-check / logout HTTP calls; a timeout shows a normal "took too long" message (`book_repository_impl.dart`, `auth_repository.dart`).
- `getTrendingBooks` and `getRecommendedBooks` no longer hide failures as empty lists; Home shows "Could not load ..." with Retry.
- Top-rated books: new optional `sql/14_top_rated_books.sql`. The app calls it first and silently falls back to the old 300-review method if the function does not exist.

## Batch 2 - bugs and cleanup
- Find Readers: `john_doe` could never be found because `_` was replaced by a space. Now escaped with `escapeLikePattern` (`core/utils/like_pattern.dart`) and searched with two `ilike` queries instead of an `or(...)` filter.
- Removed dead code: `FeedRepository.followUser/unfollowUser/isFollowing`, `NotificationRepository.createNotification` (notifications come from database triggers only), `CommunityRepository.toggleLike/hasLiked`.
- All user-visible messages are English now (about 15 Indonesian strings translated).
- New test: `like_pattern_test.dart`. (View-model tests with fake repositories were dropped on purpose: the app is tested by hand against the real database.)
- Corrections to the earlier audit: the one-by-one Google request loop is deliberate throttling when no API key is set (left as is); the "leaking" dialog controllers are not a real leak (left as is, disposing them early can throw).
- Not changed: many messages still append the raw error (`Failed to load ...: $e`), and lists have no pagination yet.

## Phase B - app logic
- B1 `notification_entity.dart`, `notification_repository_impl.dart`: `parseNotificationType` accepts `new_follower` / `newFollower` / `NEW-FOLLOWER` and a few aliases instead of silently falling back to `genreAlert`.
- B2 `core/utils/book_category.dart`, `home_view_model.dart`: category chips match by keyword (Non-Fiction, Biography, Textbook, Fantasy, Mystery now work) instead of exact string equality.
- B3 `community_entities.dart`, `community_repository_impl.dart`, `feed_repository_impl.dart` + 4 widgets: profile photos now show in discussions and comments.
- B4 `book_detail_view_model.dart`: a review posts to the feed only the first time it gets text (editing no longer creates new feed posts).
- B5 `main.dart`: DevicePreview frame is on by default only on web; `--dart-define=DEVICE_PREVIEW=true/false` overrides.
- B6 `community_repository_impl.dart`: a duplicate club name caught by the database (error 23505) becomes the normal "name taken" message.

## Phase C - database (you run these in the Supabase SQL Editor)
Verified on the real database: reply / clubActivity / communityJoin / newFollower notification triggers already exist and use the exact type names the app reads (so the old `sql/11` was dropped), 2FA is enforced server-side (RESTRICTIVE `require_aal2_when_mfa_enrolled` on all 15 tables), and most unique indexes already exist.
1. `sql/00_diagnostics.sql` (read-only) - the checks that produced the facts above.
2. `sql/10_integrity.sql` - optional; only the topic-club name index is new.
3. `sql/12_cleanup_unverified_signups.sql` - sign-up creates `auth.users` + `profiles` immediately (trigger `on_auth_user_created`), even if the email code is never entered; abandoned sign-ups block usernames and appear as ghost profiles. Preview, create the cleanup function, run once, optionally schedule with pg_cron.
4. `sql/13_strict_username_on_signup.sql` - the trigger silently renamed a taken username to `name_ab12`; now sign-up fails and the app says "username taken".
Also changed in the app: the "username taken" message on sign-up now explains how to finish an unfinished sign-up (log in with the email to enter the code).
None of the SQL was run or syntax-checked against a real Postgres (none available here).

## Phase D - verification (you)
`flutter pub get`, `flutter analyze`, `flutter test`, then the demo flows on an Android emulator. Nothing here has been compiled.

## Still on you
- Rotate and restrict the Google Books key; purge it from git history (`lib/launch.json` was committed).
- Put sql 01-09 and the `login-with-username` Edge Function into the repo.
- Decisions left open: quote privacy (quotes are public by design), reading progress (`current_page` unused).
