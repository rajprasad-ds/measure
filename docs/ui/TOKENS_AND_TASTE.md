# Visual baseline: Measure

## Authority and character
- Use this document for the shared visual language across the application.
- `volt-card-revsison-screen-design-DESIGN.md` records the approved card-detail treatment; `volt-expand-card-design-comonent-v2.html` is its interaction reference.
- `docs/design/mockup-v4.html` is a historical reference only. Do not carry forward its older palette, typography, or layout where they conflict with this baseline.
- The interface should feel athletic, high-contrast, confident, and uncluttered. Use bold hierarchy and deliberate negative space rather than dashboard decoration.

## Palette
| Token | Value | Use |
|---|---|---|
| Black | `#000000` | App canvas and image-stage background |
| Volt | `#CEFF00` | Primary action, focus, active state, key number |
| Surface | `#121212` | Cards, tiles, folds |
| Line | `#262626` / `#333333` | Borders, separators, neutral chips |
| Text | `#FFFFFF` | Headings and primary content |
| Body | `#C4C4C4` | Paragraphs and readable supporting text |
| Muted | `#9B9B9B` | Metadata and secondary labels |
| Danger | `#FF6B6B` | Negative state only |

Use volt as the single bright accent; text on a volt surface is black. Do not introduce blue, decorative gradients, or unrelated semantic colors. Use green only for positive states and danger red only for negative states.

## Typography and writing
- Use Archivo as a variable font, including its `wdth` axis. Use a clean sans-serif fallback when the font is unavailable.
- Headlines and card titles are bold and compact; body copy remains readable at normal width and weight. Use width variation to create hierarchy, not tracking or all-caps labels.
- Use sentence case for labels and headings. Preserve meaningful capitals and units such as ATP, pH, and °C.
- Prefer short labels, clear numbers, and only information that helps the next decision. Hide optional fields and their containers when no value exists.
- Let long titles wrap; never overlap titles with status chips. Detail question/solution imagery stays whole, while queue thumbnails may use cover crops.

## Shape, spacing, and hierarchy
- Detail header: 32px lower corners. Cards: 22–24px radius. Tiles and folds: 16–18px. Thumbnails: 12–16px. Chips and buttons: fully rounded.
- Use compact, consistent spacing: about 18px list padding, 24px detail padding, 10–12px between related items, and 26px before a new section.
- Question cards use horizontal rows; fact cards use a compact two-column grid. Queue thumbnails are cover crops and need not show the full image. A list card should show only the title, subject/location, status, and last-revised context that is available.
- Keep actions visually distinct from status and metadata. Avoid large account, sync, or decorative panels competing with the primary task.

## Imagery and card details
- Show question prompt and solution, or fact front and answer, as distinct sides of one card. Do not stack the two images.
- Detail images show the full photo with `object-fit: contain` and provide zoom controls for inspecting fine details. Do not force a full-image fit into compact queue thumbnails.
- Keep image labels in a small black pill with volt text. Keep page dots in a translucent black pill so they remain visible over light and dark photos.
- Use an SVG cross centered in the 42px black close button; do not use a text `×`.
- Present linked items and optional detail fields only when they have data.

## Motion and interaction
- Controls: 150–210ms; screen transitions: about 280ms; sheets and card expansion: about 300ms.
- Prefer transform and opacity animation; avoid changing layout in response to the same scroll value that is being changed.
- Card imagery has one spring-driven expansion. Do not cross-fade the two card sides.
- Support native touch swiping. For mouse paging, capture the pointer, lock to an axis after 8px, drag one-to-one, change sides after 50px, and restore scroll snapping after the release animation.
- Respect `prefers-reduced-motion` and retain keyboard navigation, visible focus, and accessible names for icon-only controls.

## Practice metric semantics
- Accuracy and average time use the last seven days, with recent sessions weighted more heavily; show a low-data/empty state where applicable.
- Chapter coverage is the percentage of syllabus chapters meeting their configured threshold of committed, chapter-attributed right/wrong attempts (90 by default). Selecting or touching a chapter alone does not count as coverage.
- The practice streak measures consecutive working days meeting subject question targets based on each subject's previous-working-day count; configured days off pause it.
- Show total questions practiced and saved-fact count without inventing comparison deltas. "Wrong question" is excluded from questions practiced.

## Anti-patterns
- No dark-grey app canvas, competing accent colors, decorative gradients, or all-caps labels.
- No empty placeholders for optional content, text that is clipped to avoid wrapping, or image pairs stacked as if they were one card.
- No arbitrary color-coded status without a text label.
- No nav that participates in document flow or appears only after scrolling.
- Keep the bottom navigation outside transformed screen containers so it stays viewport-fixed; reserve safe-area and content clearance.
