# Visual baseline: Measure

## Authority and aesthetic
- Visual authority: the current Home implementation. `docs/design/mockup-v4.html` is a historical style reference, not authority for current metrics or layout.
- Target: restrained, high-contrast study instrument; deliberate, editorial, compact, not a generic admin dashboard.
- Preserve the current dashboard's hierarchy and metric semantics; use the reference mockup only for compatible visual details.
- Prefer native-feeling typography: system stack `-apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif`; use Roboto only where the source mockup explicitly requires it. Do not use novelty/funky display fonts for metrics.
- SF fonts are not guaranteed on Windows/Android; fall back cleanly to system sans.

## Palette roles
| Role | Rule |
|---|---|
| App background | `#141414` |
| Card surface | `#050505`–`#111111` |
| Lime | `#a3ff3c`; active/action affordance only |
| Green | favourable measured change only |
| Red | unfavourable measured change only |
| Neutral | default border, labels, separators and unknown comparisons |
| Divider | gradient fade; never a flat solid grey rule |

**Colour is semantic, not decoration.** Keep dashboard metric chips neutral; do not introduce comparison deltas that the data does not provide.

## Typography and number formatting
- Metric values: clear, white, tabular numerals, confident weight.
- Labels: small, muted, closely associated with values.
- Average time/question: readable human duration. Prefer `3.7s` for sub-minute averages; `1m 03s` for longer values. Avoid stopwatch-looking `0:03.7` and never show hours for ordinary per-question averages.
- Use a serious system sans, not a novelty typeface.

## Metric semantics
- Use neutral metric chips without fabricated comparison deltas.
- Accuracy and average time use the last seven days, with recent sessions weighted more heavily; show low-data/empty states where applicable.
- Chapter coverage is the percentage of syllabus chapters meeting their configured threshold of committed, chapter-attributed right/wrong attempts (90 by default). A session touching or selecting a chapter alone does not count as coverage; "Couldn't solve" and "Wrong question" do not count toward the threshold.
- The current streak measures consecutive working days meeting subject question targets based on each subject's previous-working-day count; configured day-offs pause it.

## Shape, spacing and hierarchy
- Subject target rows and rings form the upper portion of the practice overview.
- Four metric chips share compact rounded geometry and neutral borders; labels remain legible on narrow screens.
- Question and saved-fact totals appear beneath the overview, not as a fabricated comparison.

## Anti-patterns
- No redundant Today/date masthead.
- No giant account card or sign-out section interrupting the primary task.
- No text-only bottom navigation.
- No nav that participates in document flow or appears only after scrolling.
- No arbitrary colour, coloured headline values, or decorative status borders.
- No `0:03.7` stopwatch formatting for average time/question.
- No claim that a chapter is complete merely because it was practised.
- No account/sync/study schedule UI competing with the Create Session action.

## Motion
- Controls: 150–210ms; screen: ~280ms; sheets: ~300ms.
- Animate transform/opacity only; respect `prefers-reduced-motion`.
- A transformed/animated ancestor can change the containing block for descendants using `position: fixed`. Keep the bottom navigation outside transformed screen containers (or render it in a root-level portal) so it remains viewport-fixed throughout scrolling.
