# Component and state matrix

All interactive components must consider: default, hover, active, focus-visible, disabled, loading, empty, error. Mark inapplicable states N/A.

## Home utility bar
- One compact top row integrates sync state, signed-in email + sign-out action, and today's study interval status.
- Use compact icon/status clusters and truncation; do not stack separate large sync, account and schedule cards.
- Signed-in state: show email in small muted text and a clearly accessible Sign out action in the same utility region. Do not send the user to a large account panel just to sign out.
- Signed-out state: concise sign-in/backup affordance.
- Sync states: syncing, synced, pending/offline, error must remain distinguishable.
- Study interval: show today's frozen status and next available interval as space permits; tap opens schedule detail.
- Default/hover/active/focus-visible/disabled/loading/error states must remain legible at mobile width.

## Create Session (primary action)
- The strongest action and primary visual focal point on Home.
- Keep multi-chapter selection, duration and starting question grouped in one clear form. Each selected chapter shows its subject.
- Account settings, sync detail and schedule editing must not visually interrupt or dominate this flow.
- Primary button must have clear enabled, disabled, loading and focus-visible states.

## Practice overview
- Subject target rows compare today's committed attempt count with each subject's previous-working-day count and sit beside progress rings.
- Four neutral metric chips show recent accuracy, recent average time, chapter coverage, and practice streak.
- Accuracy and average time use the last seven days with recent sessions weighted more heavily. Show a low-data/empty state rather than suggesting precision when fewer than 15 attempts/questions are available.
- Coverage counts a syllabus chapter when its configured committed right/wrong attempt threshold is met (90 by default); selection alone is not progress.
- The practice streak requires each subject with history to meet its daily question target; configured days off pause the streak. It is not a combined practice/revision streak.
- Show total questions practiced and saved fact count below the metrics. "Wrong question" is excluded from questions practiced.
- Empty: `—`, no delta. Error: retain last valid local value where safe; otherwise show unavailable.

## Account and sync detail
- Full account management belongs on the Sync/account destination or a deliberate detail view, not as a large block in the Home task flow.
- Home only exposes compact email/sign-out and sync status.
- Sign-out must call the actual sign-out handler; never render an inert shortcut.

## Bottom navigation
- Four destinations with recognizable icons and labels.
- Fixed/floating relative to the viewport, not the scrollable Home content.
- Must remain visible at initial page load and while scrolling.
- Must be outside any transformed/animated screen ancestor that could capture fixed positioning.
- Reserve content bottom inset so the nav does not obscure controls.
- Include safe-area inset and keyboard/focus handling.

## History panel
- Scrollable inset container, a quiet neutral separator, and compact session cards.
- Empty/loading/error states remain inside the same container.

## Shared card treatment
- Use black as the canvas, `#121212` for card surfaces, and volt only for primary actions, focus, active states, and key numbers.
- Keep card titles bold and readable; labels use sentence case. Do not rely on color alone to communicate status.
- Hide optional fields and their containers when they have no value. Titles wrap instead of overlapping neighboring metadata.
- Show question and solution photos whole. Keep a photo-led card's front and back as separate, navigable sides rather than stacking the images.

## Revision queues
- Keep question cards as horizontal rows and fact cards in a two-column grid.
- Give each queue a clear type-specific heading and useful available context; do not combine question and fact items into one indistinct priority list.
- Let queue thumbnails use cover crops; preserve the full question/solution imagery in detail and omit metadata that is unavailable.
- Provide visible hover, focus-visible, selected, disabled, loading, empty, and error states as applicable.

## Revision detail hero
- The expanded card uses one spring-driven hero with horizontally paged prompt/solution or fact-front/answer sides. When a question has multiple solution images, include each as a numbered solution page in the hero.
- Put image labels at the upper left and keep page dots in a translucent black pill for contrast on any photo.
- Use a centered SVG cross in the black close button; icon-only controls need accessible names and visible focus.
- Touch uses native horizontal swiping. Mouse dragging captures the pointer, locks to horizontal or vertical after 8px, moves the track one-to-one, and pages after a 50px release threshold.
- Detail images use contain sizing and expose a zoom view with zoom controls; open at fit-to-view without upscaling small source images, and report zoom relative to the original image size.
- Only allow image paging while the hero is fully expanded. Restore scroll snapping after smooth paging finishes, including a timeout fallback.
- Keep dots clickable and support left/right arrows. Respect reduced-motion settings.
- A downward vertical drag at the top may dismiss the detail; vertical movement elsewhere scrolls the detail content.
