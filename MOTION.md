# MOTION.md — Bend Simulator look and motion

The app is a shop-floor tool first. The redesign makes it calm, minimal and quietly animated, without making it slower, harder to read, or harder to tap with gloves.

## Rules that never bend

- Tap targets stay at least 44 px. Number fields, the angle and backgauge X stay as large as today.
- Contrast for text stays at WCAG AA or better. Status colours (up = blue, down = red, ok = green, warning = amber) keep their meaning.
- No animation delays input. Every move is 120–420 ms, and the user can tap through it.
- `prefers-reduced-motion: reduce` switches every animation off.
- Operator mode stays plain, high contrast and still: only the step change moves.
- Everything works offline. No web fonts and no image requests from the network. Artwork is inlined.

## Idea

One motif: **a flat line that folds.** It is what the machine does. It appears as the logo mark, the loading animation, the splash, and the line under the step tabs. A flat sheet with a single crease, in paper white and ink, with one red signal colour.

## Colours

| Role | Token | Value | Use |
|---|---|---|---|
| Ground | `--bg` | `#F3F1EC` | page, warm paper |
| Surface | `--card` | `#FFFFFF` | cards, sheets |
| Ink | `--ink` | `#16181B` | text, active states, header text |
| Ink 2 | `--ink2` | `#5C6068` | secondary text |
| Muted | `--mute` | `#A3A39E` | hints, carets |
| Line | `--line` | `#E4E1DA` | hairlines (1 px), field borders |
| Accent | `--red` | `#D42A20` | signal red: primary button, logo crease, active step, progress |
| Accent 2 | `--blue` | `#2156D9` | up, backgauge, gauge numbers |
| OK / warn | `--green` / `--amber` | `#1B7F45` / `#A8580B` | status |

The red header bar goes away: the header becomes paper with ink text and a red folded-line mark. Red is kept for the one thing to press.

## Type

- System font stack (offline). Headings weight 800 with letter-spacing −0.02 em. Labels 11–12 px, uppercase, tracking 0.08 em, in ink 2.
- All numbers use `tabular-nums` so values don't jump while they change.

## Shape

- Radius 16 px for cards, 12 px for fields, full round for chips.
- Hairline 1 px borders instead of drop shadows. The only shadow is under the bottom sheet and the floating bar.

## Motion tokens

| Token | Value | For |
|---|---|---|
| `--e-out` | `cubic-bezier(.16, 1, .3, 1)` | entrances (expo out) |
| `--e-io` | `cubic-bezier(.65, 0, .35, 1)` | moves between two places |
| `--e-spring` | `cubic-bezier(.34, 1.4, .64, 1)` | small pops (chip on, toast) |
| `--t1 / --t2 / --t3` | 160 / 280 / 420 ms | quick / normal / large |
| `--stagger` | 40 ms | per item, max 6 items |

## Where things move (from the motion skill: one object changes shape, leave a ghost, stagger by a beat, keep the hold alive)

1. **Step tabs (Part · Check · Simulate):** one red line under the tabs slides and stretches to the active tab (one object moving between places, `--e-io`, 420 ms).
2. **Screen change:** the cards of the new screen rise 12 px and fade in, one after another (40 ms stagger, 280 ms each).
3. **Bottom sheet:** slides up from the bottom with `--e-out`, the backdrop fades; it slides down on close.
4. **Edge card open:** the body unfolds (rise + fade), the caret turns.
5. **Chips and segmented buttons:** the chosen one pops (scale 0.96 → 1, `--e-spring`), colour cross-fades.
6. **Step change in Simulate and operator mode:** the big angle and X roll in from below; the old value leaves a faint ghost moving up (`--t2`). Only on a real step change, not on every redraw.
7. **Loading (busy, photo reading):** the spinner is replaced by the motif — a line that folds to 90° and opens again, with a faint ghost of the flat line. A thin red progress line below keeps moving during the hold.
8. **Toast:** rises with `--e-spring`, leaves by fading down.
9. **Splash on launch:** the folded-sheet artwork with the name, ≤ 900 ms, once per launch, tap to skip, skipped with reduced motion. Never shown in the single-file build's print view or operator mode.

## Artwork (ComfyUI, local SDXL)

- **Folded sheet:** a single white sheet with one crease on paper ground, soft daylight shadow, lots of empty space. Used in the splash and as a quiet header image in the menu sheet.
- Delivered as small inlined WebP/JPEG (≤ 40 KB each) in `js/art.js`, so the single-file build keeps working.
- App icons (192, 512, Apple touch, SVG) redrawn as the red folded-line mark on paper; drawn as vector, not generated, so they stay sharp.

## Not changing

Layout, flows, wording, the 3D renderer's geometry, the simulation, and the job card print layout (paper output stays plain). The 3D viewer background is retinted to the new paper tone.
