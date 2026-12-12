# Measure — Revision Module: Final v1 Formula and Database Specification

## 1. Core design principles

The revision module has two independent systems:

1. **Question revision:** improves retention and problem-solving ability.
2. **Fact-card revision:** improves long-term retention of facts.

The systems can influence one another through explicitly selected forgotten facts and linked-card feedback, but their review records and priority calculations remain separate.

### Rules applying to both systems

- Every question and every fact card remains eligible for revision.
- Priority determines which cards are selected; interval is an input to priority, not an eligibility condition.
- Never remove a fact card from the revision cycle because it appears mastered.
- Use the latest relevant feedback as the primary evidence.
- Historical records are retained for analysis, but old failures must not create permanent penalties.
- Store actual review evidence and scheduling state, not calculated priority scores or estimated ability.
- Calculate priority dynamically when selecting cards.

---

# PART A — QUESTION REVISION

## 2. Question revision feedback

Question revision has four possible outcomes:

| Result | Meaning |
|---|---|
| `right` | Correct, at a comfortable speed |
| `right_slow` | Correct, but took too long |
| `wrong` | Attempted but answered incorrectly |
| `couldnt_solve` | Could not solve the question |

No photo upload is required because the original QuestionCard already exists.

For `wrong` and `couldnt_solve`, the student can identify which linked fact cards contributed to the failure. They can also create a new fact card.

Only explicitly selected facts are affected. Merely having a link between a question and a fact card does not count as forgetting that fact.

### Forgotten fact handling

When a student selects a fact card as forgotten:

1. Save the question revision record.
2. Create a fact review event with the outcome `forgot`.
3. Record its source as `question_revision`.
4. Reset the selected fact card's interval to 2 days.
5. Update its last-reviewed timestamp.
6. Apply the same Again priority effect used in normal fact revision.

If the student creates a new fact card during this process, create it, link it to the question, and include its ID in `forgottenFactIds`.

`forgottenFactIds` must be empty for `right` and `right_slow`.

## 3. Question revision interval

The first question revision initializes its interval to 2 days, regardless of the original practice result.

| Latest revision result | New interval |
|---|---:|
| `wrong` | Reset to 2 days |
| `couldnt_solve` | Reset to 2 days |
| `right_slow` | Keep current interval |
| `right` | Add 3 days, maximum 10 days |

Progression after comfortable successful reviews:

`2 → 5 → 8 → 10 → 10 days`

The interval is updated after each question revision. It does not determine whether the question can be selected.

## 4. Question priority formula

Question priority combines two dimensions:

- Retention weakness: how likely the student is to forget the knowledge needed.
- Problem-solving weakness: how difficult it is for the student to independently solve the question.

### 4.1 Outcome risk values

Assign each result two risk values between 0 and 1.

| Result | Retention risk (R) | Problem-solving risk (S) |
|---|---:|---:|
| `right` | 0.10 | 0.10 |
| `right_slow` | 0.20 | 0.60 |
| `wrong` | 0.85 | 0.85 |
| `couldnt_solve` | 1.00 | 1.00 |

These are initial product-design weights, not scientifically established probabilities.

The distinction for `right_slow` is intentional: the student demonstrated knowledge, but the question still exposes a problem-solving weakness.

### 4.2 Subject weighting

| Subject | Retention weight | Problem-solving weight |
|---|---:|---:|
| Mathematics | 0.50 | 0.50 |
| Physics | 0.50 | 0.50 |
| Chemistry | 0.65 | 0.35 |

Calculate the combined weakness:

`W = (retention weight × R) + (problem-solving weight × S)`

This means Chemistry gives greater importance to retention, while Mathematics and Physics treat both dimensions equally.

### 4.3 Time urgency

Let:

- `D` = days elapsed since the latest relevant review.
- `I` = current question revision interval in days.

Calculate:

`U = min(D / I, 1)`

Urgency increases as the question approaches and passes its interval, but is capped at 1.

### 4.4 Final question priority

`Question Priority = 100 × W × (0.25 + 0.75 × U)`

The 25% baseline ensures that a recently reviewed question does not immediately receive zero priority.

The remaining 75% grows with elapsed time.

The result is between 0 and 100.

### 4.5 Example

Consider a Mathematics question with a 2-day interval.

| Latest result | Immediately after review | After 1 day | After 2+ days |
|---|---:|---:|---:|
| `right` | 2.5 | 6.25 | 10 |
| `right_slow` | 10 | 25 | 40 |
| `wrong` | 21.25 | 53.13 | 85 |
| `couldnt_solve` | 25 | 62.5 | 100 |

The values are illustrative. They demonstrate the intended ordering:

- Comfortable success produces low priority.
- Slow success leaves a meaningful problem-solving weakness.
- An incorrect answer produces high priority.
- Being unable to solve produces the highest priority.

### 4.6 Before the first question revision

Before a question has a `question_reviews` record, use its latest valid original practice feedback as the initial evidence.

Map the practice result to the corresponding revision risk values:

- Correct at comfortable speed → `right`
- Correct but took too long → `right_slow`
- Incorrect → `wrong`
- Could not solve → `couldnt_solve`

`wrong_question` is an invalid-question signal, not evidence of the student's ability. It must not be treated as an ordinary wrong answer.

Use the latest valid practice attempt timestamp as the elapsed-time reference and initialize the revision interval to 2 days when the question enters revision.

After the first question revision, use the latest question revision record as the primary evidence. Original practice feedback remains available as history but no longer contributes to question priority.

## 5. Fact-card influence on question priority

A fact card's revision feedback can also affect every question linked to it.

This is a secondary priority influence; it must not replace the question's own latest revision evidence.

Use the latest review record for each linked fact card:

| Latest fact-card result | Question priority influence |
|---|---:|
| Again | +15 |
| Hard | +7 |
| Good | 0 |
| Easy | 0 |

For each linked fact card, multiply the influence by:

`0.25 + 0.75 × fact urgency`

where fact urgency is calculated using that fact card's own interval and elapsed time.

Use the **largest positive influence** among linked fact cards, rather than adding every influence together. This prevents questions with many linked facts from receiving an artificially large score.

Final question priority:

`Final Question Priority = min(100, base question priority + strongest fact influence)`

A later successful fact review replaces the earlier failure as the latest evidence for that fact card, so its old influence disappears.

---

# PART B — FACT-CARD REVISION

## 6. Fact-card revision feedback

Fact-card revision has four ratings:

| Rating | Meaning |
|---|---|
| Again | Could not recall the fact |
| Hard | Recalled it, but with considerable difficulty |
| Good | Recalled it with some effort |
| Easy | Recalled it effortlessly |

Fact-card priority has only one objective: retention.

There is no problem-solving dimension.

## 7. Fact-card interval rules

The starting interval is 2 days.

| Rating | Interval update |
|---|---|
| Again | Reset to 2 days |
| Hard | Keep the current interval |
| Good | Add 3 days |
| Easy | Add 3 days |

Example:

`2 → 5 → 8 → 11 → 14 → 17 days`

There is no fixed maximum interval in this v1 design.

Fact cards remain in the revision cycle indefinitely.

A fact card selected as forgotten during question revision receives the same interval update as Again.

## 8. Fact-card priority formula

Fact-card priority depends on three things:

1. The latest recall rating.
2. The time elapsed since the latest review.
3. How long the student managed to retain the fact before the latest successful recall.

### 8.1 Base risk by rating

Assign the following initial risk values:

| Rating | Base risk |
|---|---:|
| Again | 1.00 |
| Hard | 0.70 |
| Good | 0.35 |
| Easy | 0.20 |

The values express the relative urgency of reviewing a fact after each outcome.

Again receives the highest risk because the student could not recall the fact. Easy receives the lowest risk because recall was effortless.

### 8.2 Retention evidence from the previous interval

A successful recall after a longer gap is stronger evidence of retention than a successful recall after a short gap.

Let:

- `G` = days elapsed between the previous review and the latest review.
- `I_previous` = interval that was active before the latest review.

Calculate:

`Gap Ratio = G / I_previous`

For successful ratings only (`Hard`, `Good`, `Easy`), calculate:

`Evidence Factor = 1 / (1 + 0.20 × ln(1 + Gap Ratio))`

For Again:

`Evidence Factor = 1`

The evidence factor reduces the priority associated with successful recall after a longer gap.

It does not give credit to a failed recall.

For a card's first review, use an evidence factor of 1 because there is no previous review gap to evaluate.

### 8.3 Current urgency

Let:

- `D` = days since the latest fact review.
- `I_current` = current fact-card interval.

Calculate:

`U = min(D / I_current, 1)`

### 8.4 Final fact-card priority

First calculate adjusted risk:

`Adjusted Risk = Base Risk × Evidence Factor`

Then calculate:

`Fact Priority = 100 × Adjusted Risk × (0.25 + 0.75 × U)`

The result is between 0 and 100.

The 25% baseline ensures that a recently reviewed fact card still has a nonzero priority.

### 8.5 Example

Assume a fact card has a 5-day interval.

| Latest rating | Immediately after review | After 2.5 days | After 5+ days |
|---|---:|---:|---:|
| Again | 25 | 62.5 | 100 |
| Hard | 17.5 | 43.75 | 70 |
| Good | 8.75 | 21.88 | 35 |
| Easy | 5 | 12.5 | 20 |

These values assume an evidence factor of 1, such as when there is no previous review history.

For Good, Easy, and Hard, successful recall after a longer previous gap reduces the adjusted risk and therefore produces a lower priority than the table.

### 8.6 Question-to-fact cross-feedback

When a fact card is explicitly selected as forgotten during question revision:

- Record a fact review with rating Again.
- Set its interval to 2 days.
- Update its last-reviewed timestamp.
- Apply the same priority calculation as a normal Again result.
- Record `source = question_revision`.

This ensures that a fact forgotten during problem-solving receives exactly the same scheduling treatment as a fact forgotten during direct recall.

---

# PART C — DATABASE CHANGES

## 9. QuestionCard changes

Add these fields:

| Field | Type | Purpose |
|---|---|---|
| `revisionIntervalDays` | number | Current question revision interval |
| `revisionLastReviewedAt` | timestamp or null | Timestamp of latest question revision |

Do not add:

- `revisionLastResult`
- `consecutiveFailures`
- `abilityScore`
- `retentionScore`
- `problemSolvingScore`
- `priorityScore`

The latest result can be retrieved from `question_reviews`.

The priority is calculated dynamically.

Existing fields such as `timesSeen` and `lastSeenAt` must retain their original meaning as general exposure information. Do not silently repurpose them as revision state.

Existing `priorityBoost` and `boostUpdatedAt` should not be used as duplicate storage for the new formula. Reuse them only if their existing semantics are confirmed to match the secondary fact-feedback influence described above; otherwise calculate that influence from review history.

## 10. New table: question_reviews

Create a separate table for question revision events.

Suggested schema:

| Field | Type | Purpose |
|---|---|---|
| `id` | string | Unique review ID |
| `questionId` | string | Reviewed question |
| `sessionId` | string | Revision session |
| `reviewedAt` | timestamp | Review timestamp |
| `result` | enum | `right`, `right_slow`, `wrong`, `couldnt_solve` |
| `timeMs` | number or null | Time spent on the question |
| `forgottenFactIds` | string array | Explicitly selected forgotten fact cards |

Important:

- `forgottenFactIds` must be empty for `right` and `right_slow`.
- It may contain multiple IDs for `wrong` and `couldnt_solve`.
- Do not store the six practice cause categories in this table.
- Do not store a calculated priority score.
- Do not store a separate copy of the latest result on QuestionCard.

The original practice `attempts` table remains unchanged. Question revision events belong in `question_reviews`.

## 11. FactCard changes

The existing FactCard already has scheduling-related fields, including:

- `stage`
- `dueAt`
- `reps`
- `lapses`
- `lastReviewedAt`

Add:

| Field | Type | Purpose |
|---|---|---|
| `revisionIntervalDays` | number | Explicit current interval in days |

Keep `dueAt` as the next scheduled review timestamp, calculated from the latest review timestamp and current interval.

Keep `lastReviewedAt` as the latest fact-card review timestamp.

The explicit interval field is useful because the new formula and interval rules must not depend on an opaque stage number.

Existing `stage`, `reps`, and `lapses` may remain for compatibility or historical/UI purposes, but they must not independently contribute to the new priority formula.

Do not add a stored fact priority score or separate retention estimate.

## 12. FactReviewRecord changes

The existing fact review record already stores information such as:

- `factId`
- `reviewedAt`
- `outcome`
- `stageBefore`
- `stageAfter`
- `source`
- `attemptId`

Extend it to preserve the new review evidence:

| Field | Type | Purpose |
|---|---|---|
| `rating` | enum | `again`, `hard`, `good`, `easy` |
| `intervalDaysBefore` | number or null | Interval before the review |
| `intervalDaysAfter` | number | Interval after the review |
| `questionReviewId` | string or null | Source question revision, if applicable |

Keep the existing `outcome` field for compatibility if other parts of the application depend on `recalled` and `forgot`.

For new records:

- Again → `outcome = forgot`
- Hard, Good, Easy → `outcome = recalled`

The new `rating` field preserves the distinction between the three successful ratings.

For question-to-fact feedback:

- `source = question_revision`
- `rating = again`
- `questionReviewId` references the originating question review.

For normal fact revision:

- `source = fact_revision`
- `rating` stores the student's selected rating.

Keep the existing `attemptId` field if it is still needed for historical practice feedback compatibility. Do not use it as a substitute for `questionReviewId`.

Old records without `rating` must remain readable. Do not invent historical Hard, Good, or Easy ratings for them.

## 13. SessionRecord

The existing `sessionKind` already supports:

- `question_revision`

Do not introduce a separate session type for fact revision if the current implementation already represents fact revision through its existing session structure.

Question revision records must reference their session through `sessionId`.

Fact revision records should continue using the existing session association if present.

---

# PART D — CROSS-FEEDBACK AND DATA INTEGRITY

## 14. Cross-feedback rules

There are two directions of cross-feedback.

### Question revision → fact cards

Only explicitly selected forgotten fact cards are affected.

- Again effect.
- Interval reset to 2 days.
- Fact review history records `question_revision` as the source.
- The question review stores the selected IDs in `forgottenFactIds`.

### Fact revision → questions

When a fact card receives:

- Again: all linked questions receive a stronger secondary priority influence.
- Hard: all linked questions receive a smaller secondary priority influence.
- Good or Easy: no additional question priority influence.

Use the latest fact review event for each linked fact card. A newer review replaces the previous event as the source of its current influence.

Do not permanently accumulate boosts from old failures.

## 15. Transaction and consistency requirements

The following operations should be atomic wherever possible.

### Saving a question revision

1. Save the `question_reviews` record.
2. Update the QuestionCard's interval and last-reviewed timestamp.
3. For every selected forgotten fact ID:
   - Create its FactReviewRecord.
   - Set its rating to Again.
   - Update the FactCard interval to 2 days.
   - Update its last-reviewed timestamp and `dueAt`.
4. Commit the changes together.

### Saving a fact revision

1. Create the FactReviewRecord with the selected rating.
2. Update the FactCard interval according to the interval rules.
3. Update its last-reviewed timestamp and `dueAt`.
4. Commit the changes together.

If the application supports offline-first operation, these changes must be saved locally first and synchronized without duplicating review events.

Use stable review IDs to make synchronization idempotent.

---

# PART E — IMPLEMENTATION AND MIGRATION

## 16. Local database migration

Update the Dexie database schema:

1. Add the `question_reviews` table.
2. Add indexes for `questionId`, `sessionId`, and `reviewedAt`.
3. Add `revisionIntervalDays` and `revisionLastReviewedAt` to QuestionCard.
4. Add `revisionIntervalDays` to FactCard.
5. Extend FactReviewRecord with the new fields.
6. Preserve all existing review history.

Do not delete old attempts or fact reviews.

### Initial values

For existing questions:

- Do not invent question revision history.
- Use the latest valid practice feedback for initial priority until the first question revision.
- Initialize the question interval to 2 days when it enters revision.

For existing fact cards:

- Preserve existing review history.
- Initialize `revisionIntervalDays` from the existing scheduler state where possible.
- If it cannot be recovered reliably, use the current valid `dueAt` and `lastReviewedAt` difference where available.
- If neither can establish an interval, initialize to 2 days.
- Do not fabricate historical ratings.

## 17. Supabase migration

Create the new `question_reviews` table with:

- Primary key `id`.
- Foreign key to the question.
- Foreign key to the session.
- Review timestamp.
- Result enum or validated text value.
- Time spent.
- `forgotten_fact_ids` JSONB array.

Add the new QuestionCard and FactCard scheduling columns.

Extend the existing fact review table with:

- `rating`
- `interval_days_before`
- `interval_days_after`
- `question_review_id`

Add appropriate foreign keys and indexes.

### Security

Follow the existing Supabase Row Level Security approach.

A user must only be able to read or modify revision records belonging to their own data.

The new question review table must not weaken the existing ownership checks on questions, sessions, or fact cards.

---

# PART F — TESTING AND ACCEPTANCE CRITERIA

## 18. Question revision tests

Verify:

- First question revision initializes its interval to 2 days.
- Wrong and couldn't-solve reset the interval to 2 days.
- Right-slow leaves the interval unchanged.
- Right adds 3 days, capped at 10.
- Mathematics and Physics use equal weights.
- Chemistry uses the higher retention weight.
- Priority rises with elapsed time.
- A recent failed review does not produce zero priority.
- Latest question revision feedback replaces original practice feedback for priority.
- Old failures do not permanently accumulate.
- Only explicitly selected forgotten facts receive Again.
- Creating a new fact card during feedback also creates the link and the cross-feedback record.
- Fact-card feedback affects linked questions according to the secondary influence rules.

## 19. Fact-card revision tests

Verify:

- Again resets the interval to 2 days.
- Hard keeps the interval unchanged.
- Good and Easy each add 3 days.
- A longer successful recall gap reduces the adjusted risk.
- Again receives no successful-recall gap credit.
- Priority increases as time passes.
- Fact cards never become ineligible because of a high interval or repeated success.
- A forgotten fact selected during question revision receives exactly the same Again treatment as a normal fact revision.
- Good or Easy replaces an older failure as the latest evidence.
- Fact review history preserves its source and rating.

## 20. Final product rules

The implementation must follow these principles:

1. Question revision and fact revision have separate feedback records and separate priority formulas.
2. Question priority measures retention and problem-solving weakness.
3. Fact priority measures retention only.
4. All cards remain eligible; selection is based on calculated priority.
5. Intervals influence priority but never act as strict eligibility gates.
6. Latest feedback is the primary evidence.
7. Cross-feedback is explicit and traceable.
8. Historical feedback is preserved without permanent failure penalties.
9. Calculated priority is not stored in the database.
10. Existing practice attempts remain separate from question revision events.

**Formula status:** These are the proposed v1 formulas and initial numeric coefficients. They should be implemented behind pure, independently testable calculation functions and validated against representative review histories before release. The coefficients can be tuned later without changing the database structure or rewriting historical review records.