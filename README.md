# Bend Simulator: LEK NCP175-40 press brake

A press brake bending simulator for phones. It runs in the browser with no server, no internet and no libraries.

**For the phone (best):** open https://soq1.github.io/bend/ in Chrome, then *Add to Home screen* / *Install app*. After the first visit it works **without internet**, and updates itself when online.
**Single file:** copy `dist/bend-simulator.html` to the phone and open it (works offline, but cannot be installed as an app).
**To run locally on a PC:** `python -m http.server 5173`, then open http://localhost:5173

### On the shop floor
- **Bend calibration** (Menu → 📏 Bend calibration, or the button on the Check screen when a tool combination is *estimated*): cut a strip, measure its flat length, bend it, measure both legs on the outside. The app works out the real K-factor for that material + thickness + die + punch and uses it for every flat length (Check screen shows *✓ calibrated*). Several test bends are averaged.
- **Springback learning:** after a bend, type the measured angle in the step card (or operator mode) and tap *Learn*. The next program angle uses your machine's real springback (average of the last 5 measurements, scaled to the bend angle).
- **Backgauge fingers:** each step shows the finger height **R** (raised when gauging on a bent flange) and the two finger positions **Z** from the bend centre. Warns when the edge is too narrow for two fingers or too high to reach.
- **Handling warnings:** heavy blanks (> 15 kg), large sheets, and steps where the sheet sticks out more than 800 mm toward you.
- **Operator mode** (Simulate → ⛶ Operator mode): full screen, one step at a time with a huge angle, backgauge X, tools and a yellow *Do now* box when the part must be flipped or turned. Big Back / ↻ / Next buttons; swipe left/right also works. Phone back button exits.
- **Screen stays on** while you are on the Simulate screen.
- **Backup** (Menu → Backup): saves all saved parts and the tool library to one `.json` file (share it to another phone or keep it safe). *Restore from backup* adds parts that are not already there and replaces the tool library.
- **Change the step order** (step card → ▲ Earlier / ▼ Later): the app re-checks that exact order, shows red steps if something now collides, and locks it (🔒 *manual order*). Tap *↺ auto* to let the app choose again. A hem close can't move before its pre-bend.
- **Tool stations** (Simulate → *Tool stations*): set up several punch + die pairs side by side on the bed, e.g. R0.5 + V3 at one end and the hem tool next to it. Each station has a length; *Suggest from plan* fills them in. The plan then walks between stations instead of changing tools, each step says which station to use, and a bed drawing shows where they sit. Warns when a bend is longer than its station or the stations don't fit on the 4 m bed.
- **Production time** (Simulate): time per part and for the whole batch (quantity) including tool setups. Change the seconds for load, stroke, flip, setup… in Menu → Tools.
- **Job card** (Menu → 🖨 Job card): one A4 sheet with 3D/front/top/side views with sizes, the flat blank, the step table (angle, program angle, X, R, tools/station, handling), tool setups, production time, notes, the part photo and a QR code that opens the part on another phone. *Print / PDF* uses the phone's print dialog (save as PDF there).
- **Resume after reload:** if the phone reloads the page or kills the tab, the app reopens on the same screen and step of the same part (this tab only; a changed part starts at Part).
- **Part library** (Menu → Save / Saved parts): customer, job number, quantity, notes and a photo of the real part. Search by any of them, *Copy* a part to make a variant, and tap *✓ Made* to record the last-made date.
### Controller program
- **Controller program** (Simulate → 🖥 *Controller program*, or Menu): one row per step with the **Y** ram depth, **X** backgauge, **R** finger height, **Z** finger positions, the target angle and the program angle (springback included), bend length, force, bend speed, slow-down point and opening, tools/station and handling.
- **Y** is worked out from the die V, the inside radius and the program angle. It is also shown on the step card and in operator mode. When you correct an angle with *Learn*, the Y follows.
- **Y as:** *Depth below die top* (default) or *Ram position*. For ram position, enter the controller's Y reading with the punch touching the die top and the punch + die height of that set. Other tool sets are corrected by their height. *X offset* shifts every X if the backgauge zero differs.
- **Copy** (tab-separated, pastes into a spreadsheet), **CSV** download, or **Print** (A4 landscape) to type it into the controller.
- The controller model on the LEK NCP175-40 is not known yet, so this is a generic table. Once the model is known (Delem, ESA, Cybelec…), a native program file can be added on top of the same data.

### More part shapes
- **Tabs (partial flanges)** (edge card → *Tabs*): only parts of an edge get the flange. Give each tab a start and a width. All tabs on one edge share the same flange profile. The punch still covers the full width from the first to the last tab, the backgauge fingers are placed on the tabs, and the force uses only the tab length.
- **Hem styles:** *Closed*, *Open* (closed onto a spacer of the gap thickness), *Teardrop* (round bulb, the edge touches the sheet) and *Rolled* (curl with a radius and an angle of 180–330°). The flat length follows the style, and each step tells you which spacer or tool to use.
- **Joggle (Z offset)** (flange type *Joggle*): offset height, wall angle and the length after the offset. A small offset whose two bends sit closer than the die can hold is made in **one hit with the offset punch and die** (in the tool list, with a max offset height). A bigger offset becomes two normal bends.
- **Holes and cutouts** (card *Holes and cutouts*): round or rectangular, on the base or on any flange. They are shown in 3D, in the flat pattern and in the DXF export. You get a warning when a hole is closer than **2t + r** to a bend (it will distort) or sits outside its face.
- **Corner cuts:** a chamfer or a round on each base corner. Flanges next to a cut start after it. A chamfer can have two sizes (a along X × b along Y), so its edge can sit at any angle.
- **Flanges on angled edges:** a chamfered corner gets its own edge card (↗ *Angled edge front-right* and so on), where you add a flange just like on a straight edge. It shows in 3D, in the flat pattern and in the DXF export. The plan turns the part to the chamfer angle (for example *Turn 35°*) and picks a die no longer than the angled bend.
- **Corner relief for boxes** (card *Holes and cutouts* → *Corner relief*): a round or square notch at every base corner where two flanges meet, so the bends don't tear or bulge. Leave the size empty for auto (t + r), or type your own. The app shows how many corners get one. New parts start with round auto relief; older saved parts and DXF imports keep their corners as they were. DXF import recognizes round and square reliefs.
- **DXF import** now also reads holes (CIRCLE and rectangular cutouts), corner cuts and tabs.
- **Limit:** the base is still a rectangle with cut corners; fully free-form base shapes are not supported. DXF import does not read flanges on angled edges yet (add them in the angled edge card after import). A DXF with diagonal bend lines or odd cutouts is imported without them and tells you what it skipped.

### Photo or PDF of a drawing → part
- Part screen → *Import drawing* → 📷 **Photo or PDF of a drawing**. Take a photo of the paper drawing or pick a PDF. Claude (Anthropic's AI, model Claude Opus 5.5) reads the dimensions and returns the part: base size, flanges per edge (length, angle, up/down, hem), corner cuts, angled-edge flanges, base holes, material and thickness.
- A review sheet shows what it read, how sure it is, and anything it simplified. Set the thickness if the drawing has none, then *Use this part*. **Compare every size with the drawing before bending.**
- Needs internet and **your own Anthropic API key** (create one at platform.claude.com → API keys). The key is saved only in this browser and sent only to api.anthropic.com; *Remove saved key* deletes it. Each reading is billed to your API account, roughly 5–15 US cents.
- Photos are scaled down to 2000 px before sending. Works best with a sharp, straight photo of a drawing with written dimensions.
- **Undo / redo** on the Part screen (↶ ↷ on the 3D preview, or Ctrl+Z / Ctrl+Y).
- **Cancel** a long calculation from the busy screen. The sequence search runs in the background so the phone stays responsive.

## How it works

1. **Part (hand input).** Choose the material, the thickness (0.88 / 0.9 / 0.95 / 1–3 mm), the laser film side and whether dimensions are outside or inside. Enter the base rectangle X × Y.
   Tap an edge (Front / Right / Back / Left) to add flanges. Each flange can have more flanges added onto it in a chain, for returns, hats, Z shapes and hems.
   Each flange has: a length, an angle (the included angle, as on drawings: 90°, 135°…), Up or Down, and a type (Normal / Hem / Radius R20 / R25).
   Templates: L, U, Z, Hat, C with returns, Tray, Box with returns, Hem trim. The live 3D preview updates while you type.
2. **Check.** Shows a 3D view plus Front / Top / Side orthographic views with full dimensions. It also shows the outer size, the flat blank size for laser cutting (with DXF export, bend lines on the BEND_UP and BEND_DOWN layers), weight, K-factor, and the tools chosen.
   The operator compares this with the drawing or a real part and ticks "model matches". Only then can bending be generated.
3. **Simulate.** The best bending sequence is found by search. Each step shows:
   - an animation in the machine view or the cross-section view (like a Delem screen)
   - backgauge X, the punch, and the segment combination (for example 295 = 200+50+20+15+10)
   - the die, the force against 175 t, how to handle the part (flip or turn), which way the film faces, and the springback program angle
   - collisions (punch, ram/clamp, die, table), shown in red
   - every bend is done from the front of the machine: the operator holds the part body, and the flange goes to the backgauge
4. **Tools for this step** (in each step card). The recommended punch and die are marked ★. Tools that work for this step can be tapped; tools that won't work are grey and show why (collides, flange short, V too small, tip too big, past gauge, over tonnage). Picking a tool keeps the bend order and recalculates the steps (and the flat length if the die changed). Steps with your own pick show ✎ in the step list; *Use recommended* undoes it.
5. **Tools you have** (Check screen, and bottom of the Simulate screen). Tick the punches (R3.0, R0.5, R0.2, acute) and V-dies you have available. The plan uses only the ticked ones and picks the best for each step; on Simulate, tap *Generate with these tools* after changing ticks. The ticks are saved with the part. Hem and R20/R25 radius tools are always used automatically. Unticked tools show as grey *not ticked* in the step cards.

## Calculation model (summary)

- **Flat length:** straight = L − setback at each end. The setback is tan(θ/2)·(r+t) when θ ≤ 90°, otherwise (r+t). Each bend adds θ·(r + K·t), with K = 0.5 − 0.18·e^(−0.6·r/t). You can override K under Menu → Tools.
- **Inner radius:** air bending gives r = 0.16·V for steel/galv, 0.21·V for stainless and 0.14·V for aluminium, but never less than the punch tip radius. Radius bends use the R20/R25 set.
- **Die choice:** only ticked dies are considered; a per-step pick wins. Otherwise it aims for V ≈ 8·t, needs the flange to be at least 0.72·V, and penalizes V below 4·t. The punch tip radius is matched to t and must fit the V.
- **Force:** 68·t²/V·(UTS/450) t/m. Hem flattening is about 5× that.
- **Springback (estimate):** the material value is for a 90° bend and scales with the bend angle (a 45° bend gets half). Measured test bends replace it.
- **Your own tools** (Menu → Tools): add any punch (gooseneck, straight, acute, radius, hemming, offset) or die (V, radius, offset), copy or delete one, and rename it. Enter its sizes (V, angle, tip radius, height, width, body and throat, rated load, segments); the preview shows the shape. Every ticked tool is a candidate: for each bend the app picks the best fit by V ≈ 8t, tip radius, tool angle (it must be smaller than the bend's inside angle, so sharp bends get acute tools), load, and then collisions in the simulation, trying the other punches when one hits. The last bending punch and the last V die cannot be deleted.
- **Load per metre:** force ÷ bend length is checked against the die's rated load, the punch's rated load and the machine's maximum t/m (Menu → Tools). Over any limit the step fails and names the smallest wider V that fits; the automatic die choice avoids overloaded dies. Hem flattening is checked against the punch and the machine only. **The ratings are estimates** (V3 20, V8 40, V32+ 100 t/m; gooseneck 50, R0.2 40, acute 30; machine 88 t/m = full tonnage over half the bed): enter the catalog / die-marking values and the LEK manual value.
- **Machine length:** a bend longer than the 4 m machine fails the plan, even if the punch segments add up to more.
- **Angles:** an empty angle means 90°; anything outside 1–179° is an error.
- **Hem:** pre-bend in the V die to the die angle, then close with the hemming punch.
- **Sequence:** beam search. Each candidate step is checked for collisions at 50% and 100% of the bend against your tool shapes, the clamp, the die holder and the backgauge range.
  The search scores fewer tool changes, fewer flips and turns, and outer bends first. Segmented punch lengths are fitted between existing walls by subset-sum over the 835 mm sectional set.

## Check the tool data (Menu → Tools)

Each punch and die has a live side-profile preview. Gooseneck punches have editable body width, throat depth and throat height; dies have V, angle, height and width. The machine card has the finger R range and finger face height.

The default library comes from your tool list. Please check these values against the real tools:
- **V8 die:** height 30 mm and width 22 mm are assumed; enter the real ones. With V8 in the library, 0.9–2 mm sheet now uses V8 instead of V32 (smaller radius ≈ 1.3 mm, minimum flange ≈ 6 mm), so thin-part flat sizes come out about 0.25 mm shorter per bend than before. Untick V8 on the Check screen to go back.
- **"V-opening 3mm":** V3 is very small. If it is really V6, edit it.
- **Punch height 65 mm, from your list:** with this height, U channels with walls above about 50 mm hit the clamp. The simulator reports this in red. If the real punches are taller, enter the real height.
- **Die angle, height and width, and clamp width:** typical values are assumed (86°). Enter the real ones for exact collision results.
- **Segments:** the default is `835*4, 300, 200, 100H, 100H, 50, 40, 20, 15, 10`, where H means a horn piece.

## Import from a drawing

The whole app runs on one JSON part model (`Model.newPart()`). Any importer only has to fill in that JSON, and the Check and Simulate screens work unchanged.

| Source | Feasible? | How |
|---|---|---|
| DXF flat pattern from SolidWorks (with bend lines and notes) | **Done** (`js/dxf.js`) | Part screen → Import DXF flat pattern. See below. |
| PDF drawing, photo of a drawing | **Done** (`js/photo.js`) | Read by Claude with your own API key, then checked in a review sheet. See *Photo or PDF of a drawing* above. |
| SolidWorks .SLDPRT | Not directly | The format is closed. Export STEP or DXF from SolidWorks instead. STEP could be read in the browser with opencascade.js (WASM, about 30 MB). |

## DXF import (done)

In SolidWorks: right-click the Flat Pattern → Export to DXF/DWG → Sheet metal → tick **Geometry**, **Bend lines** and **Sketches / Bend notes**. Units mm (inch files are converted).

What the importer does:
- Reads LINE, LWPOLYLINE/POLYLINE (with arcs), ARC, CIRCLE, TEXT/MTEXT and blocks (INSERT).
- Finds bend lines by layer name containing "BEND" or a dashed/center/phantom linetype. If none are found, you choose the layer in the review sheet.
- Reads notes like `UP 90.00° R 1.00` / `DOWN 45°` next to each line. Without notes, each bend starts as UP 90° and is marked "default — check!".
- Rotates a tilted drawing so the bend lines are horizontal/vertical, picks the base rectangle, and assigns the outer bend lines to the Front/Right/Back/Left flange chains.
- Converts the blank back into outside flange lengths with **your** tooling (radius and K from the chosen die), so the Check screen shows what this machine will really produce from that blank.
- Review sheet: blank preview with numbered bend lines, Up/Down and angle per bend, thickness (a DXF has no thickness), then "Use this part".

Limits: diagonal bend lines, and bends on a flange that run across the flange (a tab bent off a side wall), are skipped with a warning. Holes are ignored (not needed for bending). Our own DXF export now writes the same notes, so export → import round-trips exactly (tested on 8 part types).

## Development

- `npm test` (or `node --test`): flat length, DXF round trip, planner, worker and tool-library tests. GitHub Actions runs them on every push.
- `node build.mjs` **after every change**: stamps a new version into `index.html` and `sw.js` (so installed phones pick up the update) and rebuilds `dist/bend-simulator.html`. CI fails if you forget.
- `node tools/make-icons.mjs`: regenerates the app icons.

## Files

- `js/model.js`: part definition, bends, flat pattern, 3D geometry for any bend state
- `js/planner.js`: placement in the machine, punch length fitting, collisions, sequence search
- `js/tools.js`: machine, punches, dies, materials (editable, saved on the phone)
- `js/render3d.js`: small WebGL renderer with touch controls
- `js/views.js`: part, machine and tool meshes, dimensions, flat pattern, DXF export
- `js/dxf.js`: DXF import (parser, bend-line detection, blank → part model)
- `js/photo.js`: photo / PDF of a drawing → part, read by Claude through the Anthropic API with the user's own key
- `js/art.js`: launch and menu artwork (made locally with ComfyUI), inlined so the app works offline
- `MOTION.md`: the look and motion rules (colours, type, timing, where things move)
- `js/app.js`: phone UI; `js/i18n.js`: English and Mongolian strings
- `js/worker.js`: runs the planner in a background thread
- `js/qr.js`: small QR code encoder for the job card
- `sw.js`, `manifest.webmanifest`, `icons/`: offline install (PWA)
- `tests/`: automated tests; `ROADMAP.md`: planned upgrades
