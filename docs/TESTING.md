# Manual test checklist

Run the automated checks first: `npm test` and `npm run build`. The GitHub Actions workflow also runs tests, type-checking, and a production build on each branch update.

## 1. Account and local session

1. Confirm the app requires Google sign-in. Sign in, refresh, and confirm the Supabase session is restored. Sign out and confirm the app returns to the sign-in screen.
2. Start a practice session by selecting one or more chapters (including chapters from different subjects), duration, and starting question number. Confirm topic selection is not part of session setup and each selected chapter is shown with its subject.
3. In a multi-subject session, time Q1 on one subject, switch tabs, and time Q1 on another. Confirm switching pauses the first timer, each subject keeps its own question number and elapsed time, and returning to a subject restores its saved question. Refresh during an active session and confirm the separate tracks survive reload.
4. Let the global session timer reach zero. Confirm the session ends at its exact end timestamp and moves directly to feedback without overtime.
5. Leave an inactivity warning unanswered. Confirm it remains a warning and does not automatically terminate the session.

## 2. Normal-practice feedback

Test each of the five outcomes separately:

1. **Right and fast:** records result/time, creates no question card, and advances.
2. **Right but slow:** asks whether a faster/better method was found. No means no card. Yes captures, in order: question image, faster method (text/images/both), intrinsic difficulty, then topic attribution. The faster method must be stored as the new card's solution.
3. **Wrong:** asks for exactly one primary cause first, then requires a question image, a solution (text, one or more ordered images, or both), intrinsic difficulty, and topic attribution. Forgotten fact/formula additionally requires linking or creating a fact card.
4. **Couldn't solve:** follows the same required capture sequence as Wrong, but does not offer calculation/execution slip as a cause.
5. **Wrong question:** records result/time, creates no question card, asks for no cause, and contributes to neither accuracy nor topic-weakness signals.

Also verify:
- The question label is optional; the question image is mandatory.
- A solution can be text-only, image-only, or text plus multiple ordered images.
- Easy/Medium/Hard is mandatory for each new question card and cannot be changed after it is saved.
- The searchable topic picker appears in the individual feedback flow, not session setup.
- Back navigation preserves entered data and returns to the correct previous step.
- A forgotten fact/formula cannot be bypassed; feedback cannot complete until a fact card is linked or created.
- Only one primary cause is stored. A slip subtype is optional detail, not another primary cause.

For a session with multiple selected chapters, verify:

- Every non-"Wrong question" attempt requires a chapter from the session's selected chapters in the feedback flow.
- Selecting a chapter keeps topic and card attribution within that chapter; a question cannot be reassigned to an unselected chapter.
- "Wrong question" can complete without chapter attribution.
- Back navigation preserves the selected chapter and the rest of the feedback.

## 3. Fact cards

1. Create a fact card with text-only front and image-only back.
2. Create another with image-only front and text-only back.
3. Confirm each side rejects being completely empty.
4. Create and link a fact card from a Forgotten fact/formula question. Confirm the link appears from both card details.
5. Link an existing fact card and confirm it satisfies the dependency. Try to finish without resolving the dependency and confirm the app blocks completion.

## 4. Session summary

1. Confirm the summary shows total timed questions, Right and fast, Right but slow, Wrong, Couldn't solve, Wrong question, active time, average time per question, and accuracy.
2. Confirm question-card and linked/created fact-card counts are correct.
3. Confirm **View question details** is collapsed by default and expands to show each question's result, time, cause, topics, intrinsic difficulty, and linked fact count where applicable.
4. Confirm Wrong question is included in total timed questions but excluded from accuracy and weakness signals.
5. In a multi-chapter session, confirm each selected subject/chapter is listed with its own coverage threshold and attempts count toward the chapter actually selected during feedback.

## 5. Home dashboard metrics

1. Confirm accuracy and average time use the last seven days, with more recent sessions weighted more heavily; confirm the low-data state appears below 15 attempts/questions.
2. Confirm chapter coverage counts chapters that meet their configured right/wrong attempt threshold (90 by default), excluding "Couldn't solve" and "Wrong question."
3. Confirm subject target rows compare today's committed attempts with each subject's previous-working-day count, and a configured day off pauses the practice streak.
4. Confirm "Wrong question" is excluded from questions practiced and from subject target counts.

## 6. Local persistence, cloud sync, and images

1. In browser developer tools, inspect the IndexedDB `jee-practice` database. Confirm sessions, attempts, question cards, fact cards, links, image metadata, and image blobs persist after reload.
2. Confirm each signed-in user's session/card/link/image metadata records are associated with the authenticated Supabase user ID.
3. Apply all Supabase migrations in timestamp order, including:
   - `20261123120000_wrong_question_attempts.sql`
   - `20261123130000_question_difficulty.sql`
   - `20261123140000_question_solution_image_list.sql`
   - `20261123150000_fact_card_text_or_image.sql`
   - `20261125120000_weekly_study_schedules.sql`
   - `20261125130000_feedback_grace_period.sql`
   - `20261125140000_chapter_thresholds.sql`
   - `20261126100000_multi_chapter_attempt_attribution.sql`
   - `20261216090000_google_drive_backend_oauth.sql`
   - `20261216110000_google_drive_google_subject.sql`
4. Confirm the Google Drive API is enabled and the OAuth web client has the Worker callback URL under Authorized redirect URIs. Apply the backend OAuth migration and configure the Worker secrets and `ALLOWED_APP_ORIGINS` as described in the README. Never put the Google client secret, service-role key, or token-encryption key in frontend variables.
5. Connect Drive, confirm the browser is redirected to Google, grant the `drive.file` permission, and verify Measure returns with Drive connected. Reload the browser and confirm the connection remains connected without another consent prompt.
6. Upload a photo and confirm the image status changes to Uploaded. Confirm image metadata syncs to Supabase with the Drive remote ID and survives reload.
7. Create a revision plan containing remote-only images. Confirm the planned session is saved before image preparation, the start action waits for every required image to be cached locally, and the revision timer starts only after readiness succeeds. Test an unavailable image and retry.
8. Test multiple solution images. Confirm their order is preserved after reload and cloud sync.
9. Test offline: create feedback and cards while offline, then reconnect. Confirm local records remain intact and sync without duplicates.
10. Sign in on another device/browser and confirm cards, fact links, and images can be retrieved. Do not treat a card record syncing as proof that its image bytes and Drive metadata also synced.
11. Sync a multi-chapter session and confirm selected subject/chapter pairs and each attempt's subject/chapter attribution round-trip without changing legacy single-chapter sessions.
12. Apply `20261126100000_multi_chapter_attempt_attribution.sql` before deploying the client version that syncs multi-chapter sessions.

## 9. Google Drive authorization, image readiness, and revision time

1. Connect a Google account, reload the browser, close/reopen the tab, and confirm Drive remains connected without a new Google authorization. Confirm no Google refresh token or access token is present in browser storage.
2. Open two Measure accounts in separate browser profiles. Connect different Google accounts and confirm each account sees only its own Drive connection and images.
3. Start several simultaneous image downloads for one account. Confirm token refresh is coalesced, each image is downloaded once, and successful blobs are cached in that account's IndexedDB.
4. Revoke the app's Google permission from the Google Account security page. Confirm Drive moves to reauthorization-required, metadata sync still succeeds, and only an explicit reconnect prompts again.
5. With Drive disconnected, create a revision session that needs remote images. Confirm the created session and its identity persist, but no revision timer or active study interval starts. Connect Drive and retry; confirm the same created session is prepared and started only after every required prompt, solution, smarter-approach, queued-fact, and linked-fact image is local.
6. Repeat with one missing or deleted Drive image. Confirm the session remains created, reports the preparation failure, and can be retried without creating a duplicate session or starting the timer.
7. Create a revision session whose images are all already local while Drive is disconnected. Confirm no Drive authorization is requested and the session starts normally.
8. For question revision, spend time solving and then spend additional time entering feedback. Confirm Study Interval counts only the solving activity segments. For fact revision, confirm the actual review/rating activity is counted, while paused gaps are excluded.
9. Confirm long fact prompts shrink adaptively on revision home tiles and question/fact detail titles remain readable on narrow and wide screens.
10. Confirm a successful backend OAuth connection does not itself trigger a full Drive upload/sync. Use **Sync now** for explicit synchronization, and confirm normal startup sync checks the backend connection rather than depending on browser-memory token state.

## 7. Session commit integrity

1. Attempt to save a session with a timed question missing its result, cause, question card, solution, difficulty, required topic, or forgotten-fact link. Confirm the session is not committed.
2. After all required feedback is complete, save the session and confirm exactly one attempt record exists per timed question.
3. Repeat sync and confirm no duplicate sessions, attempts, cards, links, or image metadata are created.

## 8. Feedback navigation and independent fact links (regression checks)

1. Start a normal practice session with at least two timed questions. For a right-but-slow question, choose **Yes, save my approach**.
2. Upload a question photo and enter a question label. Continue to the solution/approach step, upload a solution photo and enter solution text.
3. Press **Back** to return to question capture. Confirm the original question photo preview and label are still present without re-uploading. Continue again and confirm the solution photo and text are still present.
4. Repeat the Back/Next round trip more than once. Confirm neither side loses its selected image or text.
5. For a Wrong/Couldn't solve question with cause **Missing fact or formula**, create a new fact card before saving the session. Confirm the fact card appears in the fact library/search independently of the question card.
6. Press the **×** beside the linked fact. Confirm the link disappears from this question, but the fact card remains in the fact library/search and can be linked again.
7. Link an existing fact card, unlink it, navigate Back/Next, and confirm the relationship state remains correct.
8. Save the session with the fact linked. Confirm exactly one active question–fact link exists. Repeat with the fact unlinked and confirm the fact remains but no active link exists.
