# Bend Simulator — upgrade plan

Effort: **S** = under half a day, **M** = 1–2 days, **L** = 3 days or more.
Value: ★★★ = changes the result on the shop floor, ★ = nice to have.

## Where the app is weak today

| Area | Today | Risk on the shop floor |
|---|---|---|
| Flat length | Formula: K-factor and air radius = 0.16·V | Blank can be ±0.3–1 mm off per bend until it is calibrated to your machine |
| Springback | One number per material | The program angle is only a rough guess |
| Tool shapes | Punch and die outlines are estimated (65 mm height from your table, the rest assumed) | Collision results can be wrong at the edges (Hat or C returns) |
| Backgauge | Gauge = the furthest point of the part; no finger height (R axis) and no finger positions | Gauging on an already bent flange is not checked |
| Part shape | Rectangle base, full-width flanges (trimmed with ext) | No tabs, notches, holes, corner reliefs or joggles |
| Sequence | Automatic order; the operator can change tools but not the order | Operator cannot force the order they know works |
| Tool setup | One tool set at a time; every change costs a setup | Real shops stage 2–3 tools along the 4 m bed |
| Phone use | Needs internet to load; the screen may turn off; no backup | Lost parts if browser data is cleared; no use without wifi |
| Speed | Planner runs on the main thread | Big parts can freeze a cheap phone for a few seconds |
| Quality | Tests were run by hand, not stored in the repo | A later change can silently break the flat-length math |

## Phase 1 — Shop-floor ready (quick wins) ✅ done

1. **Install as an app and work offline (PWA)** — S ★★★
   A manifest and service worker, so the app installs to the home screen and runs without wifi. Includes GitHub Pages hosting at `soq1.github.io/bend`.
2. **Keep the screen awake in the Simulate screen** — S ★★
   Uses the Wake Lock API, so the phone does not dim while the operator bends.
3. **Operator mode** — M ★★★
   A full-screen view of one step at a time, with huge text: angle, X, tool, flip or turn. Large Next/Back buttons that work with gloves, and the cross-section animation on top.
4. **Backup and restore** — S ★★★
   Export or import all saved parts and the tool library as one `.json` file, and share it to another phone.
5. **Planner in a Web Worker** — S ★★
   No UI freeze, and a Cancel button while it calculates.
6. **Automated tests and CI** — M ★★
   Node tests for the flat-length math, the DXF round trip and the planner on the templates, run on every push by GitHub Actions.

## Phase 2 — Accuracy (makes the numbers trustworthy) ✅ done (item 9: editor done, real catalog sizes still needed)

7. **Bend calibration table** — M ★★★
   Bend a test strip, measure the two legs, and enter them. The app works out the real bend deduction and inner radius for that combination of material, thickness, die and punch, and saves it. Flat length then uses measured data, with the formula only as a fallback. The Check screen shows "calibrated ✓" or "estimated".
8. **Springback learning** — S ★★★
   After a bend, enter the measured angle. The app stores the correction per material, thickness and die, so the next program angle is right on the first hit.
9. **Real tool geometry** — S–M ★★★
   Enter the punch and die profiles from the LEK or tooling catalog drawings: tip angle, gooseneck depth, die shoulder width and height. This needs your drawings or the catalog page. The tool editor gets a profile preview.
10. **Backgauge fingers** — M ★★
    Model the finger height (R axis) and step. Check whether the part can rest on the finger, including when gauging on a bent flange or a hem. Show two finger positions (Z1/Z2) along the part, and warn if a finger sits in a notch.
11. **Sheet sag and handling for big parts** — S ★
    Warn when a part is larger than about 1.5 m or heavier than about 15 kg (two people, or sheet followers). Use the weight that is already calculated.

## Phase 3 — Workflow and production ✅ done

12. **Manual step order** — M ★★★
    Drag steps up or down; the app re-checks the collisions and shows the cost. Can lock the order, as already happens after a per-step tool pick.
13. **Staged tooling (several stations on the bed)** — L ★★★
    For example: R3.0 + V32 at the left, the hem tool in the middle, R0.5 + V8 at the right. The planner then treats moving between stations as cheap and only a re-setup as expensive. Shows a bed layout drawing with segment positions and horns.
14. **Job card (print/PDF) with a QR code** — S ★★
    One A4 sheet: 3D views, flat with sizes, step table, tool setup, and a QR code that opens the part on a phone.
15. **Cycle time and batch** — S ★
    Estimated time per part (handling, flips, ram strokes) times quantity, plus a tool-change time.
16. **Part library** — M ★★
    Search, customer or job number, quantity, notes, a photo of the real part, and a "last made" date. Duplicate a part to make a variant.
17. **Undo/redo on the Part screen** — S ★

## Phase 4 — More part shapes ✅ done

Done: tabs on an edge (same profile), holes on the base and flanges with the 2t + r warning, corner chamfers and rounds, joggle in one hit with an offset tool or in two bends, closed/open/teardrop/rolled hems, and DXF import of holes, corner cuts and tabs. Later added: flanges on angled (chamfered) edges, chamfers with two sizes, and automatic round or square corner relief for boxes (also read from DXF). **Not done:** fully free-form base shapes (the base stays a rectangle with cut corners), and DXF import of angled-edge flanges.

18. **Tabs and partial flanges** — M ★★
    Several flanges on one edge, each with a start position and width.
19. **Holes, cutouts and corner reliefs** — M–L ★★
    Draw them in the flat and 3D views (from DXF, or round/rectangular by hand). Warn when a hole is too close to a bend line (closer than 2t + r, it will distort). Auto relief size for box corners.
20. **Joggle (offset) bend type** — M ★★
    Z-step with a small height in one hit using an offset tool, or two bends.
21. **More hem types** — S ★
    Open hem (gap), teardrop, and rolled.
22. **DXF: non-rectangular blanks** — L ★★
    Flanges on angled edges ✅ (in the editor). Still open: free-form base shapes, and reading angled-edge flanges from a DXF.

## Phase 5 — Machine and CAD integration (23 done, generic)

Done: a generic controller program (Y depth or ram position, X, R, Z, program angle, speeds) to print, copy or download as CSV, plus Y on the step card and in operator mode. **Still needed:** the controller model, to write its native file format. 25 is done; 24 (STEP) is skipped for now (low priority).

23. **Controller export** — M ★★★
    A step table (X, R, angle or Y, tool, speed) in the format your LEK controller can import, or a printable list for typing it in. First we need to know the controller model (for example Delem DA-53T or DA-66T, ESA, or Cybelec).
24. **STEP / SolidWorks part import** — L ★
    Possible in the browser with a WebAssembly CAD kernel (about 10 MB download). DXF flat patterns already cover most cases, so this is low priority.
25. **Photo or PDF drawing → part** ✅
    Claude reads the photo or PDF with the user's own API key and fills the part; a review sheet shows what it read and how sure it is.

## Suggested order

Phase 1 (1–6) → 7, 8, 9 → 12, 14 → 23 (once the controller is known) → 13 → Phase 4 by need.

## What I need from you

- **Controller model** on the LEK NCP175-40 (the screen brand and model) → for item 23.
- **Tool drawings** or catalog pages for the punches and dies (side profile with dimensions) → for item 9.
- **A few measured test bends** (material, thickness, die, the two leg lengths, the angle) → to seed items 7 and 8.
- **Do you stage several tools on the bed at once?** → whether item 13 is worth it.
- **Typical part size range and the most common jobs** → for the priorities in Phase 4.
