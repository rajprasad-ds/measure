# Slice 02 — Home dashboard

The current Home dashboard is intentional; this page records the shipped structure and metric semantics rather than an aspirational mockup.

## Current structure
- Compact utility area for pending feedback, sync, account, and today's Study Interval.
- Practice overview with subject target rows/rings, recent accuracy and average time, chapter coverage, and practice streak.
- Primary Create Session card with multi-chapter selection across subjects, duration, and starting question.
- Today's session history and viewport-fixed primary navigation.

## Metric definitions
- Accuracy and average time use the last seven days with recent sessions weighted more heavily.
- Chapter coverage counts chapters meeting their configured right/wrong attempt threshold (90 by default); "Couldn't solve" and "Wrong question" do not count.
- Daily subject targets compare today's committed attempts with each subject's previous-working-day count; configured days off pause the practice streak.
- No comparison deltas or sample values are fabricated.

## Likely files
- `src/App.tsx` or extracted Home dashboard component
- `src/design-system/app-shell.css`
- `src/features/navigation/MainNavigation.tsx`
- `src/features/study-interval/StudyIntervalPanel.tsx`
- Account summary component if extraction is appropriate

## Hard verification gates
- Existing study interval and session lifecycle tests remain green.
- TypeScript and production build pass.
- Verify at 375px, 768px and 1280px in a browser.
- Verify nav at initial scroll position and after long Home scrolling.
- Verify signed-in email and real sign-out action.
- Coverage is based on attempt-level chapter attribution, including multi-chapter sessions; "Couldn't solve" and "Wrong question" are excluded from the threshold.
