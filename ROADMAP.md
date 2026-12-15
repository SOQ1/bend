# Bend Simulator — upgrade plan

Effort: **S** = under half a day, **M** = 1–2 days, **L** = 3 days or more.
Value: ★★★ = changes the result on the shop floor, ★ = nice to have.

Phases 1–5 are done (see below). Phases 6–9 are the next plan, made from the check on 15 Dec 2026.

## Check on 15 Dec 2026

| What | Result |
|---|---|
| Tests and CI | 44 tests pass in 0.7 s; CI and Pages green on every push |
| Live site | Serves the latest build; first load is 125 KB in 14 files |
| Offline (service worker) | Works on localhost. **Not verified on the live site:** the browser used for checks blocks service workers on every external site (a well-known offline app failed the same way), so it needs a real-phone test |
| Planner speed (desktop) | Box quick-start 0.8 s; 24 bends 11 s (can be cancelled). A phone is likely 3–5× slower |
| Storage | Everything is in `localStorage` (about 5 MB). 200 saved parts with photos (~20 KB each) use about 4 MB, so the library is close to full at its own limit |
| Automated tests | All 44 tests cover the logic (model, planner, DXF, controller, photo, QR). The screens have **no** automated tests; they are checked by hand |
| Code size | `js/app.js` is 127 KB with 107 functions in one file, and has 42 inline styles |
| Machine data | Tool shapes are estimated, there are no measured test bends, and the controller model is unknown |

## Where the app is weak today

| Area | Today | Risk on the shop floor |
|---|---|---|
| Load per metre | ✅ Checked against die, punch and machine ratings (item 26) | The ratings are estimates until the real values are entered |
| Long parts | No beam deflection or crowning | On 3–4 m bends the middle angle comes out more open than the ends |
| Real numbers | Tools, radii and springback are estimates until test bends are entered | The blank and the angle can be off until the app is calibrated |
| Real phone | Checked only in a phone-sized browser window | Gloves, sunlight, offline install and screen wake are untested |
| Data | Saved parts live on one phone; backup is a manual file | Hits the storage limit at about 200 parts; nothing is shared between phones |
| Screens | No automated screen tests | A change can break a screen without any test failing |
| Very complex parts | 20+ bends take 10 s or more | Slow on a cheap phone |

## Phase 6 — Safety and real machine numbers (next)

26. **Load per metre check** — S ★★★ ✅ done (ratings are estimates until the catalog values are entered)
    Each die gets a rated load in t/m (editable; a default by V opening until the catalog value is known). The machine gets a maximum load per metre. The app warns, and fails the step, when force ÷ bend length goes over either limit. It also suggests a wider V that stays inside both limits. This matters more now that V8 is the automatic pick for thin sheet.
27. **Real-phone field test** — S ★★★
    I write a one-page checklist; you run it once on the shop phone:
    - install to the home screen;
    - airplane mode;
    - one full job with gloves, from Part to Operator mode;
    - reading the screen in sunlight;
    - the screen stays awake;
    - reload in the middle of a job.
    I fix what it finds.
28. **Seed calibration from first test bends** — S ★★★
    Enter 3–5 measured bends for the common material, thickness and die. Flat lengths and program angles then use measured values instead of formulas.
29. **Crowning hint for long parts** — M ★★
    Estimate how much the beam bends for the force and length, and show a crowning value or a warning on long bends. This needs to know if the NCP175-40 has crowning (manual wedges or CNC).

## Phase 7 — Data that lasts and moves

30. **Move saved parts to IndexedDB** — M ★★
    Saved parts move to the browser's database automatically, which removes the 5 MB limit. Photos can then be kept larger.
31. **Send a part to another phone** — S ★★
    Use the phone's share menu to send the part as a file, with its photo, notes and calibration. The QR link stays for quick viewing.
32. **Job history** — M ★★
    Each made batch is logged: date, quantity and the angles measured on the first part. This feeds springback learning without extra typing, and shows when a part was last made.
33. **Sync between phones** — L ★
    Only if several operators or phones are used. It needs a small server, and a decision about where the data lives.

## Phase 8 — Business and more shapes

34. **Quote / cost estimate** — M ★★
    Material cost from weight × price per kg, plus machine time × hourly rate, plus setups, gives a price per part and per batch. Weight and cycle time are already calculated.
35. **Grain direction and minimum radius warnings** — S ★
    Warn when a tight bend runs along the rolling direction of stainless or aluminium, because it can crack.
36. **Free-form blanks and angled-edge flanges from DXF** — L ★★
    The open part of item 22.

## Phase 9 — Engineering health (keeps future changes safe)

37. **Browser screen tests in CI** — M ★★
    Run the main flows in a real browser on every push:
    - Part → Check → Simulate;
    - operator mode;
    - Mongolian;
    - reload in the middle of a job.
38. **Split `app.js` by screen** — M ★
    Separate files for the part, check, simulate, sheets and operator mode. Nothing changes for the user; later work gets faster and safer.
39. **Planner for very complex parts** — M ★
    Reuse geometry between candidate steps and add a time budget above 16 bends.
40. **CSS cleanup** — S ★
    Merge the layered style blocks into one, and add a type and spacing scale. Move the inline styles into classes.
41. **Audit leftovers** — S ★
    Library search filters without rebuilding the list; tapping a chip re-draws only its own edge card.

## Suggested order (Phases 6–9)

~~26~~ ✅ → 27 → 28 (when the test bends arrive) → 37 → 30 → 34 → 29 (if the machine has crowning) → the rest by need.

Why this order:
- 26 is a safety check, and the V8 change makes it more urgent.
- 27 and 28 turn the estimates into trusted numbers.
- 37 protects everything after it.
- 30 is needed before the library reaches about 200 parts.
- 34 is the first feature that earns money rather than saving time.

## What I need from you

- **Die rated loads (t/m)** from the tooling catalog or the die markings, and the machine's maximum load per metre from the LEK manual → item 26.
- **The shop phone, for 20 minutes** of the field test → item 27.
- **3–5 measured test bends** (material, thickness, die, the two leg lengths, the angle) → item 28.
- **Does the NCP175-40 have crowning?** (manual wedges, CNC, or none) → item 29.
- **How many phones or operators** use the app → items 31 and 33.
- **Do you quote jobs?** If so, your material price per kg and the hourly machine rate → item 34.
- Still open from before: the **controller model** (item 23) and the **tool drawings** (item 9).

---

# Done (Phases 1–5)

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
