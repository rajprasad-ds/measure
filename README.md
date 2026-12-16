# JEE Practice

An offline-ready, installable PWA for timed JEE practice sessions.

## Run locally

Create `.env.local` in the project root with the Supabase project URL and
publishable key:

```env
VITE_SUPABASE_URL=https://your-project-id.supabase.co
VITE_SUPABASE_ANON_KEY=your-publishable-key
```

Never put a Supabase secret/service-role key in this frontend app. `.env.local`
is ignored by Git.

```sh
npm install
npm run dev
```

Keep the development server running while editing. Vite applies React changes
through hot reload in the open browser; ordinary edits do not need a production
build. Use `npm run build` to verify the app before deployment.

## Supabase setup

1. In the Supabase Dashboard, open **SQL Editor** and run
   `supabase/migrations/20261109230000_initial_schema.sql`.
   If you already ran the original migration before the session-sync function
   fix, also run `supabase/migrations/20261109232000_fix_upsert_session_function.sql`.
2. Run `supabase/migrations/20261110194500_attempts.sql` to add per-question
   attempts and the transaction-safe session-and-attempt sync RPC.
3. Run `supabase/migrations/20261110201500_cards.sql` to add question cards,
   fact cards, card links, review history, and card-level RLS policies.
4. Run `supabase/migrations/20261110213000_practice_image_cards.sql` to allow
   image-only question prompts and optional question solutions.
5. Run `supabase/migrations/20261110220000_image_required_cards.sql` to require
   a photo on every question prompt and on both sides of every fact card.
6. Run `supabase/migrations/20261110230000_images_table.sql` to add the
   `images` metadata table, image-level RLS, and card→image foreign keys.
7. Run the migrations in timestamp order:
   - `20261123120000_wrong_question_attempts.sql`
   - `20261123130000_question_difficulty.sql`
   - `20261123140000_question_solution_image_list.sql`
   - `20261123150000_fact_card_text_or_image.sql`
   - `20261123160000_question_smarter_approach_columns.sql`
   - `20261123170000_refresh_question_solution_constraint.sql`
   - `20261123180000_exclude_invalid_attempts_from_session_totals.sql`
8. Run `supabase/migrations/20261125120000_weekly_study_schedules.sql` to add
   the per-account weekly Study Interval schedule table and its RLS policies.
9. Run `supabase/migrations/20261125130000_feedback_grace_period.sql` to add
   the configurable feedback grace setting and committed feedback timestamp.
10. Run `supabase/migrations/20261125140000_chapter_thresholds.sql` to add
   per-account chapter coverage thresholds.
11. Run `supabase/migrations/20261126100000_multi_chapter_attempt_attribution.sql`
   to save multiple selected chapters per session and attribute attempts and
   weak topics to their actual subject and chapter.
12. Run `supabase/migrations/20261201090000_revision_module_v1.sql` to add
   revision-session fields, question reviews, and revision scheduling fields.
   The current app's cloud history sync requires this migration; without it,
   session pulls fail and data from other devices will not load.
13. Run `supabase/migrations/20261216090000_google_drive_backend_oauth.sql` and
   `supabase/migrations/20261216110000_google_drive_google_subject.sql` to add
   backend-only encrypted Google Drive credentials and one-time OAuth state.
   Browser roles have no access to either table.
14. In **Authentication → URL Configuration**, add the local redirect URL
   `http://localhost:5173/**` (and `http://127.0.0.1:5173/**` if using that
   address) to the redirect allow list.
15. Keep email/password authentication enabled. With email confirmation
   enabled, new users must confirm the email before signing in.
16. Start the app locally, create an account, and test a session. Existing
    device-only sessions are not uploaded automatically; while signed in, use
    **Import local data to this account** to opt into uploading it.

The migrations create `sessions`, `session_weak_topics`, `attempts`, `questions`,
`fact_cards`, `question_fact_links`, `fact_reviews`, `question_reviews`,
`images`, `weekly_study_schedules`, and `chapter_thresholds`, enable Row Level
Security, and add transaction-safe RPCs for syncing sessions and attempts. Weekly
schedules and chapter thresholds are isolated by Supabase user ID.
Each account can only access its own data. The syllabus catalog remains in
`syllabus.json`; sessions store the selected subject/chapter pairs and
attempts store the actual subject/chapter for each question. Attempts do not
store live question numbers. Existing saved sessions remain unchanged and do
not receive fabricated attempt records.

## Google Drive backend OAuth

Google Drive authorization is handled by the Cloudflare Worker. The browser
never receives or stores a Google refresh token. Configure a Google OAuth
**Web application** client with this exact authorized redirect URI:

```text
https://YOUR_MEASURE_DOMAIN/api/drive/oauth/callback
```

Set these Worker variables in Cloudflare:

- `SUPABASE_URL` — project URL.
- `SUPABASE_ANON_KEY` — Supabase publishable/anon key used to validate the user's session.
- `GOOGLE_CLIENT_ID` — Google OAuth web client ID.
- `GOOGLE_REDIRECT_URI` — exact callback URL registered in Google Cloud.
- `ALLOWED_APP_ORIGINS` — comma-separated exact frontend origins, e.g. `https://YOUR_MEASURE_DOMAIN`.

Store these as Cloudflare Worker secrets (never commit them):

```sh
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put TOKEN_ENCRYPTION_KEY
```

Generate the encryption key as a random 32-byte value encoded in base64. For
example, with Node.js:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

For local Worker development, create an ignored `.dev.vars` file with the
same Worker values. The Vite app proxies `/api` to the local Worker on port
8787, so run `npx wrangler dev --port 8787` in a second terminal alongside
`npm run dev`. Do not use production credentials in an untrusted local environment.

The Worker refreshes Google access tokens server-side and scopes every Drive
operation to the authenticated Measure user. A browser reload therefore does
not require another Google authorization unless the user revokes access or
Google invalidates the refresh token.

**Google OAuth publishing status matters:** if the consent screen is an
External app left in **Testing**, Google issues refresh tokens that expire
after 7 days for Drive scopes. Before relying on long-lived connections, move
the OAuth app to **In production** and complete any verification Google
requires. The backend still handles revocation, inactivity, and other token
expiry cases by requesting reauthorization when necessary.

## Data and offline behavior

Completed sessions are written to IndexedDB first. While signed in, pending
records sync when online; failed or offline uploads remain local and can be
retried with **Sync now**. All synced session history is pulled into the local
cache so history and all-time totals stay consistent across devices. Weekly
Study Interval schedules are also stored
locally first and reconciled with the signed-in account during sync. A local
daily schedule snapshot is captured once per calendar date; editing the
recurring schedule does not rewrite a snapshot already captured for today.
Signed-out sessions remain local until the user chooses to import them into an
account.

The average time per question is active time divided by the number of timed
questions; skipped questions are not included. Session summaries also store
outcome counts and weak-topic counts aggregated per session. Each timed
question's result, cause, optional slip subtype, topics, and time is also saved
as an attempt on this device and synced when online. Lifetime weak-topic totals
can be derived by summing those session records.

Question and fact cards are stored locally first and sync in dependency order.
Cards and links use soft deletion so deletions can sync to other devices.
Question source metadata is intentionally not collected. A question card needs
an image of the question. A fact card needs images for both prompt and answer.
Optional text helps search and recall. Photos are compressed and kept offline
on the device.
Cloud metadata syncs their IDs, and Google Drive stores photo backups. Downloaded
photos are cached in IndexedDB so revision sessions can prepare their complete
image queue before the revision timer starts.

The current in-progress session and feedback are saved locally in IndexedDB.
After a reload or reopen, the app offers **Resume session** or **Discard
session**. Timers resume from timestamps; if the planned end has passed, the
session resumes at feedback and a running question is closed at the planned end.

If a question stopwatch reaches eight minutes, it pauses and asks whether you
are still solving. Confirm within one minute to keep the session open; the
stopwatch stays paused until you press Start. When the stopwatch is stopped,
ten minutes without interaction triggers a one-minute confirmation before the
app moves the session to feedback. Only question stopwatch durations count as
active time.

## Validate and build

```sh
npm test
npm run build
npm run preview
```

## Hosting

The repository is connected to Cloudflare Workers Builds. `wrangler.jsonc`
configures the built `dist` directory as static assets with SPA fallback, and
the checked-in Wrangler CLI makes Git deployments reproducible.

Configure the Cloudflare build settings:

- Production branch: `main`
- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Root directory: `/`
- Build variable `VITE_SUPABASE_URL`: the Supabase project URL
- Build variable `VITE_SUPABASE_ANON_KEY`: the Supabase publishable key (never a
  secret/service-role key)
- Node.js version: `24` (set `NODE_VERSION=24` if Cloudflare does not detect
  `.nvmrc`)

Git deployments publish `main` to production and create branch/PR preview
deployments when enabled for the Worker. GitHub Actions independently runs the
unit tests, type-check, and production build on pushes and pull requests. In
the GitHub repository's **Settings → Branches**, protect `main` and require the
**Type check and production build** status check before merging.

After the first successful deployment, add the HTTPS production hostname to
Supabase **Authentication → URL Configuration** as the site URL and an allowed
redirect URL. Add a preview hostname to the allow list only if you intend to
test email confirmation from that preview.

## Google Drive setup (backend-managed OAuth)

Google Drive authorization is managed by the Cloudflare Worker. The browser
never stores a Google refresh token or receives a Google access token. The
Worker encrypts refresh tokens with AES-256-GCM before storing them in a
Supabase table that is inaccessible to browser roles.

1. Enable the **Google Drive API** in your Google Cloud project and configure
   the OAuth consent screen. Publish the consent screen to production; Google
   testing-mode refresh tokens expire after seven days.
2. Create an OAuth **Web application** client. Add the exact Worker callback
   URL to **Authorized redirect URIs**:
   `https://YOUR-WORKER-HOST/api/drive/oauth/callback`.
   Use the same callback URL in `GOOGLE_REDIRECT_URI`.
3. Apply
   `supabase/migrations/20261216090000_google_drive_backend_oauth.sql`
   in the Supabase SQL editor.
4. Set the following Cloudflare Worker secrets (never put these in Vite
   `VITE_*` variables or commit them):
   - `SUPABASE_URL`
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_REDIRECT_URI`
   - `TOKEN_ENCRYPTION_KEY`
5. Set the non-secret Worker variable `ALLOWED_APP_ORIGINS` to a comma-separated
   list of exact application origins, for example
   `https://measure.example.com,https://your-preview.workers.dev`.
6. Generate a fresh 32-byte encryption key and base64-encode it. For example,
   with Node.js:
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
   Store the result as the `TOKEN_ENCRYPTION_KEY` Worker secret. Back it up
   securely: losing it makes existing encrypted refresh tokens unreadable.
7. Add each secret using `npx wrangler secret put SECRET_NAME`, then deploy
   the Worker. Do not add the service-role key or Google client secret to
   `wrangler.jsonc`.
8. For local development, create an ignored `.dev.vars` file with the same
   Worker settings, but use
   `GOOGLE_REDIRECT_URI=http://localhost:8787/api/drive/oauth/callback` and
   `ALLOWED_APP_ORIGINS=http://localhost:5173`. Add that local callback URL
   to the Google OAuth client's Authorized redirect URIs. Run
   `npx wrangler dev --port 8787` in a second terminal and use the Vite
   development server; Vite proxies `/api` requests to the local Worker.
9. On the first connection, Measure redirects to Google. The Worker validates
   a short-lived, single-use OAuth state, exchanges the authorization code,
   encrypts the refresh token, and redirects back to the app. Later browser
   reloads restore connection status from the backend; expired access tokens
   are refreshed by the Worker.

The Worker uses the Supabase service role only server-side. The
`google_drive_connections` and `google_drive_oauth_states` tables deny access
to `anon` and `authenticated` roles. Keep the Supabase service-role key and
token-encryption key private. The app requests the Google `drive.file` scope
and creates a **JEE Practice** folder in the connected Drive.
