# Phase-1 Cline — Home Stat Section + Study Interval Polish

## Branch
`phase-1-cline` (from `phase-1`, commit `4fa380b`)

## Status
In progress. No commits yet on this branch.

---

## Locked decisions (from grill session)

| Area | Decision |
|------|----------|
| **Placement** | New stat section goes **after** `StudyIntervalPanel` and **before** existing “Start a new session” flow on the home (practice) tab. Mockup’s start button is ignored; existing start logic untouched. |
| **Recent accuracy** | Last 7 days, practice sessions only. Decay `0.5 ^ (ageDays / 3)`. `sum(decay × right) / sum(decay × attemptCount)`. `attemptCount = right + wrong + couldn'tSolve`. Null → “–” + “No practice in last 7 days”. Under 15 attempts → show value + low-data hint (“Low data, based on {n} questions”). |
| **Avg time per question** | Same 7-day window/decay. Per-question time capped at **600s** (`MAX_QUESTION_SECONDS`). Skip sessions with zero timed questions. |
| **Syllabus coverage** | All-time, no window. Per chapter: attempts = `right + wrong` across all sessions (`couldntSolve` excluded). Chapter touched if attempts ≥ chapter threshold (default **90**). Coverage = `touched / total × 100`. Recalculates next app load. |
| **Chapter thresholds** | New `chapter_thresholds` table in Dexie + Supabase (`chapterId`, `ownerUserId`, threshold, default 90). Editable on SessionSummaryScreen, synced like card data. |
| **Streak targets** | Per subject: Maths, Physics, Chemistry (fixed order, all three always shown). Target = last working day’s count in that subject. Day-offs pause, never break. Zero-history subjects shown grey/disabled (“Not yet”), do **not** block the streak. |
| **Streak chip** | “None yet” / “1 day” / “N days” / “Paused” (day-off). Not tappable. |
| **UI spec** | Frontier-model prompt + `Measure_ stat section (rings).html` mockup is authoritative. Subject colors: Physics pink `#ff2d6f`, Chemistry lime `#a6f600`, Maths cyan `#00e5d4`. No gamification, no deltas, no new metrics. |

---

## Todo list

### Phase A: Data layer — chapter thresholds
- [x] **A1.** Add `chapter_thresholds` table to Dexie schema (version 11) in `src/database.ts`
- [x] **A2.** Add `chapter_thresholds` migration + RLS to Supabase migrations (`supabase/migrations/`)
- [x] **A3.** Add sync for `chapter_thresholds` in `src/cloudSync.ts` (pull/push, upsert)
- [x] **A4.** Wire chapter threshold save into `SessionSummaryScreen.tsx` (editable number input, default 90, persisted with session)

### Phase B: Stats calculation library
- [x] **B1.** Create `src/lib/homeStats.ts` with pure functions
- [x] **B2.** Add unit tests: `src/lib/homeStats.test.ts` covering the 4 agreed cases + edge cases

### Phase C: UI component
- [x] **C1.** Create `src/features/home/StatSection.tsx` per mockup/spec:
  - Subject target rows (3 fixed, left) + concentric rings (right)
  - Chip row: Accuracy | Avg time | Coverage | Streak
  - Caption line under chips
  - Small "n questions practiced" / "n facts saved" lines below card
  - Grey/disabled state for zero-history subjects
  - Dark theme tokens with light variant
- [x] **C2.** Wire `StatSection` into `App.tsx` between `StudyIntervalPanel` and existing start flow
  - Component imported and positioned between StudyIntervalPanel and measure-insights section
  - Props passed: sessions, chapters, chapterThresholds, dayOffDates, now, totalQuestionsPracticed, factsCount
- [ ] **C2.** Wire `StatSection` into `App.tsx` between `StudyIntervalPanel` and existing start flow

### Phase D: Validation
- [ ] **D1.** Run `npm test` (vitest) — all tests pass
- [ ] **D2.** Run `npm run build` (`tsc --noEmit && vite build`) — type check + build pass
- [ ] **D3.** Manual review: stat section renders in correct position, no layout regressions

---

## Notes
- `App.tsx` is ~2,544 lines; edit carefully to avoid breaking existing session/auth/sync logic.
- `Measure_ stat section (rings).html` mockup exists at repo root — use as visual reference for ring geometry and chip layout.
- Do not add new metrics, deltas, gamification, or shadows/gradients beyond the spec.
