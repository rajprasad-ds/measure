# Decisions and gotchas

## 2026-11-25 — Dashboard metric semantics
- Context: An early dashboard proposal used signed comparison deltas and oversized stopwatch formatting.
- Decision: Superseded by the current Home dashboard: metric chips are neutral, with no comparison deltas; average time uses a readable duration.
- Why: The shipped dashboard should not imply comparisons it does not calculate.

## 2026-11-25 — Frozen study-day OFF state
- Context: First use can create today's snapshot before a weekly schedule is saved.
- Decision: Explain that today's OFF state is frozen and schedule edits begin tomorrow; never silently rewrite today's snapshot.
- Why: Historical/day-snapshot invariants take precedence.

## 2026-11-25 — Dashboard hierarchy
- Context: An early Home proposal emphasized centered central figures and gradient dividers.
- Decision: The current Home uses compact utilities, subject target rows/rings, four metric chips, a primary session form, history, and fixed icon navigation.
- Why: Preserve the intentional shipped hierarchy rather than applying the old mockup literally.

## 2026-11-25 — Syllabus coverage is undefined
- Context: Earlier Home code counted any chapter touched by a session as covered and presented a percentage.
- Decision: Do not treat merely touching a chapter as completion. **Superseded on 2026-11-26:** coverage now uses a per-chapter threshold of committed right/wrong attempts (90 by default), based on attempt-level chapter attribution.
- Why: Avoid misleading progress claims while allowing a measurable practice threshold.

## 2026-11-26 — Multi-chapter practice attribution
- Context: Practice sheets can contain questions from multiple chapters and subjects.
- Decision: Allow multiple subject/chapter selections at setup; assign each valid attempt to one selected chapter during feedback. "Wrong question" may remain unattributed.
- Why: Keep session setup focused while preserving accurate chapter/topic analytics and card attribution.

## 2026-11-26 — Current Home dashboard semantics
- Context: Several product notes described an aspirational dashboard that differs from the shipped Home screen.
- Decision: Document actual metrics separately from future goals: subject targets compare today's committed question counts with the previous working day; accuracy and average time are recent seven-day, recency-weighted measures; chapter coverage uses the configured right/wrong threshold; the current streak is practice-only and pauses on configured days off.
- Why: Keep product documentation aligned with the intentional production dashboard without implying unimplemented combined practice/revision streaks.

## 2026-11-25 — Fixed navigation and transformed ancestors
- Context: Bottom navigation appeared only after scrolling to the end of Home despite fixed-position styling.
- Decision: Keep the nav outside transformed/animated screen ancestors (or render it at app-root level via portal); test at initial and scrolled positions.
- Why: CSS transforms can establish containing blocks for fixed descendants.

## 2026-11-25 — Home utility and primary action
- Context: Separate sync, account and study schedule blocks plus a large account panel competed with Create Session.
- Decision: Combine sync, email/sign-out and today's interval into one compact utility region; keep Create Session visually dominant.
- Why: The user's primary task must own the visual hierarchy.

## 2026-11-25 — Documentation retrieval
- Context: Product, architecture and visual requirements were mixed in a large product-understanding document.
- Decision: Route builders through small single-concern docs and atomic execution slices.
- Why: Reduce irrelevant context and prevent visual rules being lost.
