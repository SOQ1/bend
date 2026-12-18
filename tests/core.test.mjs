// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { load, part, src } from './load.mjs';

const C = load();
const { Model, Planner, Views, DXF, Tools } = C;
const near = (a, b, tol = 0.02, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} expected ${b}, got ${a}`);
const derive = d => Model.derive(part(Model, d));
const sig = P => P.steps.map(s => [s.op.id, s.punch.id, s.die.id, s.place, s.ok, s.gauge == null ? '' : s.gauge.toFixed(3), s.issues.map(i => i.code).join('+')].join(':')).join(' ');

const CASES = {
  U: { x: 100, y: 1000, t: 0.9, edges: { L: [[50]], R: [[50]] } },
  Z135: { x: 60, y: 1000, t: 1.5, edges: { L: [[40, 135]], R: [[40, 90, 'down']] } },
  Hem: { x: 60, y: 2000, t: 0.9, edges: { L: [[30], [10, 0, 'up', 'hem']], R: [[12, 0, 'up', 'hem']] } },
  Tray: { x: 400, y: 300, t: 0.9, edges: { F: [[30]], R: [[30]], B: [[30]], L: [[30]] } },
  T2: { x: 120, y: 800, t: 2, edges: { R: [[40, 120]] } },
};

// ---------- flat pattern ----------
test('flat length matches the bend-deduction formula (U, 0.9 mm)', () => {
  const D = derive(CASES.U);
  assert.equal(D.errors.length, 0);
  // hand formula: straights = outside lengths minus setbacks, plus one neutral arc per bend
  const b = D.bends[0], t = 0.9;
  const ded = Math.tan(Math.PI / 4) * (b.r + t);
  const Lb = (Math.PI / 2) * (b.r + b.K * t);
  near(D.flat.w, (100 - 2 * ded) + 2 * (50 - ded) + 2 * Lb, 0.001, 'flat width');
  near(D.flat.h, 1000, 0.001, 'flat height');
});

test('flat sizes stay stable (regression snapshot)', () => {
  near(derive(CASES.U).flat.w, 196.498, 0.01); // V8 die (added v7)
  near(derive(CASES.Z135).flat.w, 136.539, 0.01);
  near(derive(CASES.Hem).flat.w, 108.489, 0.01);
  near(derive(CASES.Tray).flat.w, 456.498, 0.01);
  near(derive(CASES.Tray).flat.h, 356.498, 0.01);
});

test('K-factor and radius stay in sane ranges', () => {
  for (const d of Object.values(CASES)) for (const b of derive(d).bends) {
    assert.ok(b.K > 0.3 && b.K <= 0.5, `K ${b.K}`);
    assert.ok(b.r > 0, `r ${b.r}`);
  }
});

test('too-short flange is an error', () => {
  const D = derive({ x: 100, y: 500, t: 2, edges: { R: [[2]] } });
  assert.ok(D.errors.some(e => e.code === 'tooShort'));
});

// ---------- DXF ----------
test('DXF export -> import round trip gives the same part', () => {
  for (const [k, d] of Object.entries(CASES)) {
    const D = derive(d);
    const text = Views.flatDXF(D);
    const A = DXF.analyze(DXF.parse(text));
    assert.equal(A.lines.length, D.bends.length, `${k}: bend lines`);
    const { part: p2 } = DXF.toPart(A, { t: D.t, material: D.part.material, name: k });
    const D2 = Model.derive(p2);
    near(D2.flat.w, D.flat.w, 0.05, `${k} blank w`);
    near(D2.flat.h, D.flat.h, 0.05, `${k} blank h`);
    assert.equal(D2.bends.length, D.bends.length, `${k}: bends`);
  }
});

test('DXF note parser', () => {
  const n = DXF.parseNote('DOWN 90.00%%d R 0.48');
  assert.equal(n.dir, 'down');
  near(n.bendAngle, 90, 0.001);
  near(n.r, 0.48, 0.001);
});

// ---------- planner ----------
test('templates plan without problems, all from the front', async () => {
  for (const k of ['U', 'Z135', 'Hem', 'Tray', 'T2']) {
    const P = await Planner.plan(derive(CASES[k]));
    assert.ok(P.ok, `${k}: ${sig(P)}`);
    assert.ok(P.steps.every(s => s.place === 'back'), `${k}: front placement only`);
  }
});

test('hem: pre-bend comes before closing, closing uses the hemming punch', async () => {
  const P = await Planner.plan(derive(CASES.Hem));
  const ids = P.steps.map(s => s.op.id);
  for (const s of P.steps.filter(s => s.op.kind === 'close')) {
    assert.ok(ids.indexOf(s.op.dep) < ids.indexOf(s.op.id), 'pre before close');
    assert.equal(s.punch.kind, 'hem');
  }
});

test('ticked tools: plan uses only ticked punch and die', async () => {
  const P = await Planner.plan(derive({ ...CASES.U, avail: { punches: ['gn30'], dies: ['v40'] } }));
  assert.ok(P.steps.every(s => s.punch.id === 'gn30' && s.die.id === 'v40'), sig(P));
});

test('per-step tool pick and fixed order are respected', async () => {
  const D0 = derive(CASES.Tray);
  const P0 = await Planner.plan(D0);
  const order = P0.steps.map(s => s.op.id).reverse();
  const bid = P0.steps[0].op.bend.id;
  const D = derive({ ...CASES.Tray, stepTool: { [bid]: { die: 'v32' } } });
  const P = await Planner.plan(D, null, order);
  assert.equal(P.steps.map(s => s.op.id).join(','), order.join(','));
  assert.equal(P.steps.find(s => s.op.bend.id === bid).die.id, 'v32');
});

test('tool options mark unticked and unusable tools', async () => {
  const D = derive({ ...CASES.U, t: 1.5, avail: { punches: ['gn30', 'gn05'], dies: ['v3', 'v32'] } });
  const P = await Planner.plan(D);
  const o = Planner.toolOptions(D, P.steps[0]);
  assert.equal(o.punches.find(x => x.tool.id === 'gn02').why, 'notAvail');
  assert.equal(o.dies.find(x => x.tool.id === 'v60').why, 'notAvail');
  assert.equal(o.dies.find(x => x.tool.id === 'v3').why, 'small');
});

// ---------- worker ----------
test('worker result replays to the same plan as the main thread', async () => {
  const W = { console, setTimeout, self: { location: { search: '' }, postMessage: m => out.push(m) } };
  const out = [];
  vm.createContext(W);
  vm.runInContext(['geom', 'tools', 'model', 'planner', 'worker'].map(src).join('\n;\n'), W);
  for (const [k, d] of Object.entries(CASES)) {
    out.length = 0;
    const p = part(Model, d);
    await W.self.onmessage({ data: { id: 7, part: p, lib: Tools.lib, order: null } });
    const msg = out.find(m => m.done);
    assert.ok(msg, `${k}: worker finished`);
    const D = Model.derive(p);
    assert.equal(sig(Planner.replay(D, msg.done)), sig(await Planner.plan(D)), k);
  }
});

// ---------- tool library ----------
test('old (v3) tool library is migrated and keeps user edits', () => {
  const old = { version: 3, punches: [{ id: 'gn30' }, { id: 'gn02', segs: 'MY EDIT' }], dies: [], machine: {}, materials: {}, prefs: {} };
  const L = load(['geom', 'tools'], { storage: { 'bend.lib': JSON.stringify(old) } }).Tools.lib;
  assert.equal(L.version, Tools.DEFAULT_LIB.version);
  assert.equal(L.punches.map(p => p.id).join(','), 'gn30,gn05,gn02,off', 'R0.5 and the offset punch added');
  assert.equal(L.punches[2].segs, 'MY EDIT');
});

// ---------- phase 2: calibration, springback, backgauge, handling ----------
test('calibration: solved K reproduces the measured strip and is used for flat length', () => {
  const T = load();
  const p = part(T.Model, CASES.U);
  const D0 = T.Model.derive(p), b0 = D0.bends[0];
  // pretend the shop measured a strip that needs 0.4 mm less blank per bend than the formula
  const r = T.Model.airRadius(p.material, b0.tool.die, b0.tool.punch);
  const t = 0.9, ded = r + t, Lb0 = (Math.PI / 2) * (r + b0.K * t);
  const blank = 2 * (50 - ded) + Lb0 - 0.4;
  const s = T.Model.solveCal({ t, blank, a: 50, b: 50, incl: 90, r });
  near(s.bd, 100 - blank, 1e-9);
  near((Math.PI / 2) * (r + s.K * t), Lb0 - 0.4, 1e-9, 'Lb');
  T.Tools.addCal({ material: p.material, t, die: b0.tool.die.id, punch: b0.tool.punch.id, K: s.K, r });
  const D1 = T.Model.derive(p);
  assert.ok(D1.bends.every(b => b.cal), 'bends marked calibrated');
  near(D1.flat.w, D0.flat.w - 0.8, 0.001, 'two bends, 0.4 mm each');
  // other thickness is not affected
  assert.ok(!T.Model.derive({ ...p, t: 1.5 }).bends.some(b => b.cal));
});

test('springback: learned value replaces the estimate and scales with bend angle', () => {
  const T = load();
  const D = T.Model.derive(part(T.Model, CASES.U)), b = D.bends[0];
  const est = T.Model.springback(D.part, b, b.tool.die.id, b.tool.punch.id);
  assert.equal(est.learned, false);
  // bent at program 88°, measured 90.8° -> springback 2.8°
  T.Tools.addCal({ material: D.part.material, t: 0.9, die: b.tool.die.id, punch: b.tool.punch.id, sbr: (90.8 - 88) / (180 - 90.8), sb: 2.8 });
  const sb = T.Model.springback(D.part, b, b.tool.die.id, b.tool.punch.id);
  assert.equal(sb.learned, true);
  near(sb.sb, 2.8 * 90 / 89.2, 0.001);
});

test('backgauge: R height and finger positions are reported', async () => {
  const P = await Planner.plan(derive(CASES.U));
  for (const s of P.steps) {
    assert.ok(s.R >= 0 && s.R <= Tools.lib.machine.rMax, 'R in range');
    assert.ok(Array.isArray(s.fingers) && s.fingers.length === 2, 'two fingers on a 1 m edge');
  }
  // narrow part: one finger
  const N = await Planner.plan(derive({ x: 100, y: 50, t: 0.9, edges: { R: [[30]] } }));
  assert.ok(N.steps[0].issues.some(i => i.code === 'oneFinger'));
});

test('handling: heavy blank warns', () => {
  const D = derive({ x: 1200, y: 2500, t: 3, edges: { R: [[50]] } });
  assert.ok(D.warns.some(w => w.code === 'heavy'));
});

test('v6 library gets the V8 die after V3, edits kept', () => {
  const v6 = JSON.parse(JSON.stringify(Tools.DEFAULT_LIB)); v6.version = 6; v6.dies = v6.dies.filter(d => d.id !== 'v8'); v6.dies[1].on = false;
  const L = load(['geom', 'tools'], { storage: { 'bend.lib': JSON.stringify(v6) } }).Tools.lib;
  assert.equal(L.version, Tools.DEFAULT_LIB.version);
  assert.equal(L.dies.slice(0, 3).map(d => d.id).join(), 'v3,v8,v32');
  assert.equal(L.dies.find(d => d.id === 'v32').on, false, 'user edit kept');
});

test('v4 library gets finger data added', () => {
  const v4 = JSON.parse(JSON.stringify(Tools.DEFAULT_LIB)); v4.version = 4; delete v4.machine.rMax; delete v4.machine.fingerH; v4.machine.tonnage = 160;
  const L = load(['geom', 'tools'], { storage: { 'bend.lib': JSON.stringify(v4) } }).Tools.lib;
  assert.equal(L.version, Tools.DEFAULT_LIB.version);
  assert.equal(L.machine.rMax, 150);
  assert.equal(L.machine.tonnage, 160, 'user value kept');
});

// ---------------- Phase 3 ----------------
const HEM = { x: 60, y: 1500, t: 0.9, edges: { L: [[30], [10, 0, 'up', 'hem']], R: [[12, 0, 'up', 'hem']] } };

test('stations: plan moves between stations, no tool change', async () => {
  const st = [{ punch: 'gn05', die: 'v3', len: 1550 }, { punch: 'hem', die: 'v3', len: 1550 }];
  const P = await Planner.plan(derive({ ...HEM, stations: st }));
  assert.ok(P.ok, sig(P));
  for (const s of P.steps) {
    assert.equal(s.station, s.punch.id === 'hem' ? 1 : 0, 'hem on station 2, the rest on station 1');
    assert.ok(s.punchSegs.sum <= 1550 + 0.01, 'punch fits the station');
  }
  // worker round trip keeps the stations
  const R = Planner.replay(derive({ ...HEM, stations: st }), Planner.compact(P));
  assert.equal(R.steps.map(s => s.station).join(), P.steps.map(s => s.station).join());
});

test('stations: missing tool, short station and over-long bed are flagged', async () => {
  const noHem = await Planner.plan(derive({ ...HEM, stations: [{ punch: 'gn05', die: 'v3', len: 1550 }] }));
  assert.ok(!noHem.ok && noHem.steps.some(s => s.issues.some(i => i.code === 'noStation')));
  const short = await Planner.plan(derive({ ...HEM, stations: [{ punch: 'gn05', die: 'v3', len: 1000 }, { punch: 'hem', die: 'v3', len: 1550 }] }));
  assert.ok(short.steps.some(s => s.issues.some(i => i.code === 'stationShort')));
  const over = await Planner.plan(derive({ ...HEM, stations: [{ punch: 'gn05', die: 'v3', len: 2500 }, { punch: 'hem', die: 'v3', len: 2500 }] }));
  assert.ok(over.steps.every(s => s.issues.some(i => i.code === 'bedOver')));
  const lay = Model.stationLayout(derive(HEM).part, 4000);
  assert.equal(lay.stations.length, 0, 'no stations unless switched on');
});

test('stations off: same plan as before', async () => {
  const a = await Planner.plan(derive(HEM));
  const p = part(Model, HEM); p.stations = [{ punch: 'gn05', die: 'v3', len: 1550 }]; p.useStations = false;
  const b = await Planner.plan(Model.derive(p));
  assert.equal(sig(b), sig(a));
  assert.ok(a.steps.every(s => s.station == null));
});

test('manual order: a given order is kept and checked', async () => {
  const auto = await Planner.plan(derive(HEM));
  const ids = auto.steps.map(s => s.op.id);
  const L0 = ids.indexOf('L0'), swap = ids.slice(); [swap[L0], swap[L0 - 1]] = [swap[L0 - 1], swap[L0]];
  const D = derive({ ...HEM, seqOrder: swap });
  const P = await Planner.plan(D, null, swap);
  assert.equal(P.steps.map(s => s.op.id).join(), swap.join(), 'order kept exactly');
});

test('QR encoder: version, finder/timing patterns and format bits', () => {
  const { QR } = load(['qr']);
  const fmtOk = (q, n) => { // read both format copies, check BCH code and level L
    const g = (x, y) => q.get(x, y) ? 1 : 0;
    let a = 0, b = 0;
    const A = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
    A.forEach(([x, y], i) => { a |= g(x, y) << i; });
    for (let i = 0; i < 8; i++) b |= g(n - 1 - i, 8) << i;
    for (let i = 8; i < 15; i++) b |= g(8, n - 15 + i) << i;
    assert.equal(a, b, 'two format copies agree');
    const raw = a ^ 0x5412, data = raw >>> 10; let r = data;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    assert.equal(((data << 10) | r) & 0x7FFF, raw, 'BCH check');
    assert.equal(data >>> 3, 1, 'level L');
  };
  for (const [len, ver] of [[5, 1], [800, 20], [2500, 37]]) {
    const q = QR.make('x'.repeat(len), 'L');
    assert.equal(q.version, ver); assert.equal(q.size, ver * 4 + 17);
    for (const [cx, cy] of [[3, 3], [q.size - 4, 3], [3, q.size - 4]]) {
      assert.ok(q.get(cx, cy) && q.get(cx - 3, cy) && !q.get(cx - 2, cy), 'finder pattern');
    }
    for (let i = 8; i < q.size - 8; i++) assert.equal(q.get(i, 6), i % 2 === 0, 'timing row');
    fmtOk(q, q.size);
  }
  assert.throws(() => QR.make('x'.repeat(3000)), /too long/);
  assert.match(QR.svg('hi'), /^<svg[^>]+viewBox="0 0 29 29"/);
});

test('library v5 fills new time settings, keeps user values', () => {
  const v5 = JSON.parse(JSON.stringify(Tools.DEFAULT_LIB)); for (const k of ['tLoad', 'tSetup', 'tWalk']) Reflect.deleteProperty(v5.prefs, k); v5.prefs.tStroke = 9;
  const L = load(['geom', 'tools'], { storage: { 'bend.lib': JSON.stringify(v5) } }).Tools.lib;
  assert.equal(L.prefs.tSetup, 240); assert.equal(L.prefs.tStroke, 9);
});

// ---------------- Phase 4: more part shapes ----------------
const mk = (d, mod) => { const p = part(Model, d); mod && mod(p); return p; };

test('tabs: flange only on the tabs, fingers on tabs, force from tab length', async () => {
  const full = Model.derive(mk({ x: 200, y: 600, t: 1.5, edges: { R: [[40]] } }));
  const D = Model.derive(mk({ x: 200, y: 600, t: 1.5, edges: { R: [[40]] } }, p => { p.edges.R.tabs = [{ s: 50, w: 100 }, { s: 450, w: 100 }]; }));
  assert.equal(D.errors.length, 0, JSON.stringify(D.errors));
  assert.equal(D.chains.R.spans.map(s => s.join('-')).join(), '50-150,450-550');
  near(D.chains.R.mlen, 200, 1e-6); near(D.chains.R.blen, 500, 1e-6);
  near(full.flat.area - D.flat.area, 400 * full.chains.R.dev, 0.5, 'flange area removed');
  const P = await Planner.plan(D), s = P.steps[0];
  assert.ok(P.ok);
  for (const f of s.fingers) assert.ok(Math.abs(Math.abs(f) - 200) < 51, 'finger on a tab: ' + f);
  const Pf = await Planner.plan(full);
  near(s.force / Pf.steps[0].force, 200 / 600, 0.01);
  const bad = Model.derive(mk({ x: 200, y: 600, t: 1.5, edges: { R: [[40]] } }, p => { p.edges.R.tabs = [{ s: 550, w: 100 }]; }));
  assert.ok(bad.errors.some(e => e.code === 'tabOut'));
});

test('hem styles: blank grows closed < open < teardrop, all plannable', async () => {
  const flat = {};
  for (const hs of ['closed', 'open', 'tear', 'roll']) {
    const D = Model.derive(mk({ x: 60, y: 1000, t: 0.9, edges: { R: [[12, 0, 'up', 'hem']] } }, p => Object.assign(p.edges.R.fl[0], { hem: hs, gap: 1, bulb: 2, roll: 4, rollAng: 270 })));
    flat[hs] = D.flat.w;
    const P = await Planner.plan(D);
    assert.ok(P.ok, hs + ': ' + sig(P));
    const close = P.steps.find(s => s.op.kind === 'close');
    near(close.op.target, D.bends[0].theta, 1e-9);
    if (hs !== 'closed') assert.ok(close.issues.length, hs + ' has a tooling note');
  }
  assert.ok(flat.closed < flat.open && flat.open < flat.tear, JSON.stringify(flat));
  // teardrop leg comes back to touch the sheet
  const D = Model.derive(mk({ x: 60, y: 1000, t: 0.9, edges: { R: [[12, 0, 'up', 'hem']] } }, p => Object.assign(p.edges.R.fl[0], { hem: 'tear', bulb: 2 })));
  const pr = Model.chainProfile(D, D.chains.R, { R0: D.bends[0].theta }), end = pr.pts[pr.pts.length - 1].p;
  near(end[1], 0.9, 0.05, 'leg mid-line one thickness above the sheet');
  // old parts: gap > 0 meant open
  assert.equal(Model.hemStyle({ gap: 2 }), 'open'); assert.equal(Model.hemStyle({ gap: 0 }), 'closed');
});

test('joggle: flange shifted by H and parallel; short = one hit with offset tool', async () => {
  for (const [H, al, t, one] of [[3, 45, 1.5, true], [1, 30, 0.9, true], [10, 60, 2, false], [40, 90, 1.5, false]]) {
    const D = Model.derive(mk({ x: 200, y: 800, t, edges: { R: [[30, 0, 'up', 'joggle']] } }, p => Object.assign(p.edges.R.fl[0], { jh: H, jang: al })));
    assert.equal(D.errors.length, 0, JSON.stringify(D.errors));
    const ang = Object.fromEntries(D.bends.map(b => [b.id, b.theta]));
    const pts = Model.chainProfile(D, D.chains.R, ang).pts, a = pts[0], z = pts[pts.length - 1];
    near(z.p[1] - a.p[1], H, 0.02, `shift H${H} a${al}`);
    near(z.nl[0], 0, 1e-9, 'flange parallel to the base');
    assert.equal(D.bends[0].jog.one, one);
    const P = await Planner.plan(D);
    assert.ok(P.ok, sig(P));
    assert.equal(P.steps.length, one ? 1 : 2);
    if (one) assert.equal(P.steps[0].punch.kind, 'offset');
  }
});

test('holes: flat area, near-bend warning, outside warning, locate round trip', () => {
  const base = mk({ x: 200, y: 600, t: 1.5, edges: { R: [[40]], L: [[40]] } });
  const A0 = Model.derive(base).flat.area;
  const D = Model.derive(mk({ x: 200, y: 600, t: 1.5, edges: { R: [[40]], L: [[40]] } }, p => {
    p.holes = [{ face: 'base', shape: 'round', x: 100, y: 300, d: 10 }, { face: 'base', shape: 'round', x: 6, y: 300, d: 6 },
      { face: 'R:0', shape: 'rect', x: 300, y: 25, w: 20, h: 8 }, { face: 'R:0', shape: 'round', x: 100, y: 3, d: 4 }, { face: 'base', shape: 'round', x: 300, y: 50, d: 5 }];
  }));
  near(A0 - D.flat.area, Math.PI * 25 + Math.PI * 9 + 160 + Math.PI * 4 + Math.PI * 6.25, 0.01);
  const near2 = D.warns.filter(w => w.code === 'holeNear').map(w => w.hole).join();
  assert.equal(near2, '2,4');
  assert.ok(D.warns.some(w => w.code === 'holeOut' && w.hole === 5));
  for (const h of [D.holes[0], D.holes[2]]) { // 2 and 4 sit in a bend zone of the flat
    const loc = Model.locateFlat(D, h.c);
    assert.ok(loc, 'located'); assert.equal(loc.face, h.face); near(loc.x, +h.src.x, 1e-6); near(loc.y, +h.src.y, 1e-6);
  }
  const geo = Model.geometry(D, Object.fromEntries(D.bends.map(b => [b.id, b.theta])));
  assert.equal(geo.holes.length, 5);
});

test('corner cuts: base polygon, flanges trimmed, area', () => {
  const plain = Model.derive(mk({ x: 200, y: 300, t: 1.5, edges: { F: [[30]] } }));
  const D = Model.derive(mk({ x: 200, y: 300, t: 1.5, edges: { F: [[30]] } }, p => { p.corners = { BR: { type: 'chamfer', size: 20 }, BL: { type: 'round', size: 15 }, FR: { type: 'chamfer', size: 10 } }; }));
  assert.equal(D.errors.length, 0, JSON.stringify(D.errors));
  assert.ok(D.basePoly && D.basePoly.length > 4);
  near(D.chains.F.spans[0][0], 10, 1e-6, 'F flange starts after the FR cut');
  const cut = 200 + 225 * (1 - Math.PI / 4), trim = 10 * D.chains.F.dev;
  near(plain.flat.area - D.flat.area, cut + 50 + trim, 0.05);
  const big = Model.derive(mk({ x: 200, y: 300, t: 1.5, edges: {} }, p => { p.corners = { FL: { type: 'chamfer', size: 150 } }; }));
  assert.ok(big.errors.some(e => e.code === 'cutBig'));
});

test('DXF round trip keeps tabs, holes and corner cuts', () => {
  const cases = [
    mk({ x: 200, y: 600, t: 1.5, edges: { R: [[40]], L: [[40]] } }, p => { p.edges.R.tabs = [{ s: 50, w: 100 }, { s: 450, w: 100 }]; p.holes = [{ face: 'base', shape: 'round', x: 100, y: 300, d: 10 }, { face: 'R:0', shape: 'rect', x: 500, y: 25, w: 20, h: 8 }, { face: 'L:0', shape: 'round', x: 100, y: 20, d: 6 }]; }),
    mk({ x: 200, y: 300, t: 1.5, edges: { F: [[30]] } }, p => { p.corners = { BR: { type: 'chamfer', size: 20 }, BL: { type: 'round', size: 15 }, FR: { type: 'chamfer', size: 10 } }; p.holes = [{ face: 'F:0', shape: 'round', x: 90, y: 20, d: 5 }]; }),
  ];
  for (const p of cases) {
    const D = Model.derive(p);
    const A = DXF.analyze(DXF.parse(Views.flatDXF(D)));
    const r = DXF.toPart(A, { t: p.t, material: p.material, film: p.film });
    const D2 = Model.derive(r.part);
    assert.equal(r.warns.length, 0, JSON.stringify(r.warns));
    near(D2.flat.area, D.flat.area, 0.5, 'same blank');
    assert.equal((r.part.holes || []).length, p.holes.length);
    assert.equal(Object.keys(r.part.corners || {}).sort().join(), Object.keys(p.corners || {}).sort().join());
    for (const E of Model.EDGES) assert.equal((r.part.edges[E].tabs || []).length, (p.edges[E].tabs || []).length);
  }
});

// ---------------- Phase 5: controller program ----------------
test('controller program: one row per step, Y depth, X, hem stack, CSV', async () => {
  const C = load(['geom', 'tools', 'model', 'planner', 'cnc']);
  const M = C.Model, PL = C.Planner, CNC = C.CNC;
  // V8 (auto pick for 1.5 mm): the tip stays between just above the die top and half the V
  const D8 = M.derive(part(M, { x: 250, y: 1000, t: 1.5, edges: { R: [[40]], L: [[40, 135]] } }));
  const P8 = await PL.plan(D8);
  assert.ok(P8.ok && P8.steps.every(s => s.die.id === 'v8'));
  for (const r of CNC.program(D8, P8, D8.part).rows) assert.ok(r.depth > -D8.t && r.depth < 4, 'V8 depth ' + r.depth);
  C.Tools.lib.prefs.diePref = 'v32'; // the checks below were sized for a V32 die
  const D = M.derive(part(M, { x: 250, y: 1000, t: 1.5, edges: { R: [[40]], L: [[40, 135]] } }));
  const P = await PL.plan(D);
  assert.ok(P.ok);
  const prog = CNC.program(D, P, D.part);
  assert.equal(prog.rows.length, P.steps.length);
  for (const [i, r] of prog.rows.entries()) {
    const st = P.steps[i];
    near(r.x, st.gauge, 0.01, 'X = backgauge');
    assert.ok(r.depth > 0 && r.depth < st.die.V / 2, 'punch goes into the V: ' + r.depth);
    assert.ok(r.prog >= 0 && r.prog <= r.angle, 'program angle overbends');
    assert.equal(r.y, r.depth, 'depth mode');
  }
  const d90 = prog.rows.find(r => r.angle === 90), d45 = prog.rows.find(r => r.angle === 135);
  if (d90 && d45 && d90.V === d45.V) assert.ok(d90.depth > d45.depth, 'sharper bend goes deeper');
  // V/2·tan(β) bound: depth is less than the sharp-tip value and more than 0.6 of it
  const st = P.steps[0], r0 = prog.rows[0], g = (180 - r0.prog) / 2 * Math.PI / 180;
  const sharp = st.die.V / 2 * Math.tan(g) - D.t;
  assert.ok(r0.depth <= sharp + 1e-6 && r0.depth > 0.6 * sharp, `${r0.depth} vs ${sharp}`);
  // absolute mode: Y = Y0 + depth + (H0 − punch − die)
  Object.assign(C.Tools.lib.prefs, { cncYMode: 'abs', cncY0: 200, cncH0: 115, cncXoff: 2 });
  const a = CNC.program(D, P, D.part).rows[0];
  near(a.y, 200 + r0.depth + 115 - st.punch.height - st.die.height, 0.011);
  near(a.x, st.gauge + 2, 0.011);
  // CSV: header + one line per step
  const csv = CNC.csv(prog, r => 'bend ' + r.n, () => 'keep').trim().split('\r\n');
  assert.equal(csv.length, P.steps.length + 1);
  assert.equal(csv[0].split(',').length, CNC.COLS.length);
  assert.match(csv[0], /y_depth/);
});

test('controller program: hem close and joggle rows', async () => {
  const C = load(['geom', 'tools', 'model', 'planner', 'cnc']);
  const M = C.Model, PL = C.Planner, CNC = C.CNC;
  const p = part(M, { x: 200, y: 1000, t: 1.5, edges: { R: [[15, 0, 'up', 'hem']], L: [[30, 0, 'up', 'joggle']] } });
  Object.assign(p.edges.R.fl[0], { hem: 'open', gap: 1.5 }); Object.assign(p.edges.L.fl[0], { jh: 3, jang: 45 });
  const D = M.derive(p), P = await PL.plan(D);
  assert.ok(P.ok);
  const rows = CNC.program(D, P, p).rows;
  const close = rows.find(r => r.kind === 'close'), jog = rows.find(r => r.kind === 'jog');
  near(close.stack, 4.5, 1e-9); near(close.y, -4.5, 1e-9); assert.equal(close.x, null);
  assert.ok(jog, 'one-hit joggle'); near(jog.y, -1.5, 1e-9);
});

// ---------------- angled edges, corner relief, photo import ----------------
const box = (relief, t = 1.5) => mk({ x: 300, y: 200, t, edges: { F: [[40]], R: [[40]], B: [[40]], L: [[40]] } }, p => { p.relief = relief; });

test('corner relief: old parts have none, auto size, area, DXF round trip', () => {
  const none = Model.derive(mk({ x: 300, y: 200, t: 1.5, edges: { F: [[40]], R: [[40]] } }, p => { Reflect.deleteProperty(p, 'relief'); }));
  assert.equal(none.reliefs.length, 0, 'a part without relief keeps square corners');
  const off = Model.derive(box({ type: 'none', size: 0 }));
  const rd = Model.derive(box({ type: 'round', size: 0 }));
  const sq = Model.derive(box({ type: 'square', size: 5 }));
  assert.equal(rd.reliefs.length, 4); assert.equal(sq.reliefs.length, 4);
  const s = rd.reliefs[0].s;
  assert.ok(s > 1.5, 'auto relief is at least t + r');
  near(off.flat.area - rd.flat.area, 4 * 0.75 * Math.PI * s * s, 0.5, 'round relief area');
  near(off.flat.area - sq.flat.area, 4 * 3 * 25, 0.5, 'square relief area');
  for (const D of [off, rd, sq]) {
    const r = DXF.toPart(DXF.analyze(DXF.parse(Views.flatDXF(D))), { t: 1.5, material: D.part.material, film: D.part.film });
    assert.equal((r.part.relief || { type: 'none' }).type, (D.part.relief || { type: 'none' }).type);
    near(Model.derive(r.part).flat.area, D.flat.area, 0.5, 'same blank after DXF round trip');
  }
  // a cut corner gets no relief
  const cut = Model.derive(mk({ x: 300, y: 200, t: 1.5, edges: { F: [[40]], R: [[40]], B: [[40]], L: [[40]] } }, p => { p.corners = { FR: { type: 'chamfer', size: 20 } }; }));
  assert.equal(cut.reliefs.length, 3);
});

test('two-size chamfer removes a x b / 2', () => {
  const plain = Model.derive(mk({ x: 300, y: 200, t: 1.5, edges: {} }));
  const D = Model.derive(mk({ x: 300, y: 200, t: 1.5, edges: {} }, p => { p.corners = { FR: { type: 'chamfer', size: 60, size2: 40 } }; }));
  assert.equal(D.errors.length, 0);
  near(plain.flat.area - D.flat.area, 60 * 40 / 2, 0.05);
});

test('angled edge: flange on a chamfer, closed flat pattern, plans with a turn', async () => {
  for (const t of [0.9, 1.5]) {
    const p = mk({ x: 400, y: 300, t, edges: { F: [[30]], R: [[30]], B: [[30]], L: [[30]] } }, q => { q.corners = { FR: { type: 'chamfer', size: 60, size2: 40 } }; q.edges.FR = { fl: [Model.newFlange(30)], ext0: 0, ext1: 0 }; });
    const D = Model.derive(p);
    assert.equal(D.errors.length, 0, JSON.stringify(D.errors));
    assert.ok(D.keys.includes('FR'));
    near(D.chains.FR.blen, Math.hypot(60, 40), 0.01, 'bend length = chamfer length');
    const deg = new Map(), kk = q => q[0].toFixed(2) + ',' + q[1].toFixed(2);
    for (const sg of D.flat.segs) for (const q of sg) deg.set(kk(q), (deg.get(kk(q)) || 0) + 1);
    assert.ok([...deg.values()].every(n => n % 2 === 0), 'outline closed: no open ends');
    const P = await Planner.plan(D);
    assert.ok(P.ok, `t ${t}: ${sig(P)}`);
    assert.ok(P.steps.some(s => s.op.id === 'FR0'));
  }
});

test('photo import: request shape, answer to part, errors', async () => {
  const X = load(['geom', 'tools', 'model', 'photo']);
  const { Photo, Model: M } = X;
  const body = Photo.buildRequest({ type: 'image/jpeg', data: 'AAA' }, '1.5 mm');
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.messages[0].content[0].type, 'image');
  assert.equal(Photo.buildRequest({ type: 'application/pdf', data: 'AAA' }).messages[0].content[0].type, 'document');
  // every object in the schema is closed and lists all its keys as required
  const walk = s => { if (s.type === 'object') { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(walk); } if (s.type === 'array') walk(s.items); };
  walk(Photo.SCHEMA);
  const H = Photo.headers('k');
  assert.equal(H['anthropic-dangerous-direct-browser-access'], 'true');
  assert.equal(H['x-api-key'], 'k');

  const ans = { isPart: true, note: '', name: 'Tray', material: 'stainless', t: 1.2, dimMode: 'out', x: 400, y: 300,
    edges: [{ edge: 'F', flanges: [{ len: 30, angle: 90, dir: 'up', hem: false }, { len: 10, angle: 0, dir: 'up', hem: true }] }, { edge: 'R', flanges: [{ len: 30, angle: 135, dir: 'down', hem: false }] }, { edge: 'FR', flanges: [{ len: 20, angle: 90, dir: 'up', hem: false }] }, { edge: 'BL', flanges: [{ len: 20, angle: 90, dir: 'up', hem: false }] }],
    corners: [{ corner: 'FR', type: 'chamfer', a: 60, b: 40 }], holes: [{ shape: 'round', x: 200, y: 150, d: 10, w: 0, h: 0 }], confidence: 'medium' };
  const reply = (status, json) => async (url, init) => { reply.last = { url, init }; return { ok: status < 300, status, json: async () => json }; };
  let f = reply(200, { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(ans) }] });
  const r = await Photo.ask('k', { type: 'image/jpeg', data: 'AAA' }, '', f);
  assert.ok(r.json, JSON.stringify(r));
  assert.equal(reply.last.url, 'https://api.anthropic.com/v1/messages');
  const out = Photo.toPart(r.json, { t: 0.9, material: 'galv', film: 'top' });
  const p = out.part;
  assert.equal(p.material, 'stainless'); assert.equal(p.t, 1.2);
  assert.equal(p.edges.F.fl.length, 2); assert.equal(p.edges.F.fl[1].type, 'hem');
  assert.equal(p.edges.R.fl[0].angle, 135); assert.equal(p.edges.R.fl[0].dir, 'down');
  assert.equal(JSON.stringify(p.corners.FR), JSON.stringify({ type: 'chamfer', size: 60, size2: 40 }));
  assert.equal(p.edges.FR.fl.length, 1); assert.ok(!p.edges.BL, 'BL flange without a chamfer is dropped');
  assert.ok(out.warns.includes('phAngNoCham'));
  assert.equal(p.holes.length, 1);
  assert.equal(M.derive(p).errors.length, 0, JSON.stringify(M.derive(p).errors));

  assert.equal(Photo.toPart({ ...ans, t: 0, material: 'unknown' }, { t: 0.9, material: 'galv' }).part.t, 0.9);
  assert.equal(Photo.toPart({ ...ans, isPart: false, note: 'a cat' }).error, 'phNotPart');
  assert.equal(Photo.toPart({ ...ans, x: 0 }).error, 'phNoSize');
  assert.equal((await Photo.ask('k', { type: 'image/jpeg', data: 'A' }, '', reply(401, { error: { message: 'invalid x-api-key' } }))).error, 'phKey');
  assert.equal((await Photo.ask('k', { type: 'image/jpeg', data: 'A' }, '', reply(529, null))).error, 'phBusy');
  assert.equal((await Photo.ask('k', { type: 'image/jpeg', data: 'A' }, '', reply(200, { stop_reason: 'refusal', content: [] }))).error, 'phRefused');
  assert.equal((await Photo.ask('k', { type: 'image/jpeg', data: 'A' }, '', reply(200, { stop_reason: 'max_tokens', content: [] }))).error, 'phCut');
  assert.equal((await Photo.ask('k', { type: 'image/jpeg', data: 'A' }, '', async () => { throw new Error('offline'); })).error, 'phNet');
});

// ---------------- audit regressions ----------------
test('tiny or empty base size gives an error, never a crash', () => {
  for (const x of [1, 0.01, 0, -5, '']) {
    const D = derive({ x, y: 1000, t: 0.9, edges: { L: [[50]], R: [[50]] } });
    assert.ok(D.errors.length > 0, 'x=' + x);
  }
});

test('angle 0 or out of range is an error, empty means 90', () => {
  assert.ok(derive({ ...CASES.U, edges: { R: [[20, 0]] } }).errors.some(e => e.code === 'angleRange'));
  assert.ok(derive({ ...CASES.U, edges: { R: [[20, 200]] } }).errors.some(e => e.code === 'angleRange'));
  const D = derive({ ...CASES.U, edges: { R: [[20, '']] } });
  assert.equal(D.errors.length, 0); assert.equal(D.bends[0].theta, 90);
});

test('thickness 0 is an error', () => {
  assert.ok(derive({ ...CASES.U, t: 0 }).errors.some(e => e.code === 'thick'));
});

test('bend longer than the 4 m machine fails', async () => {
  const P = await Planner.plan(derive({ x: 100, y: 5000, t: 1, edges: { R: [[50]] } }));
  assert.equal(P.ok, false);
  assert.ok(P.steps[0].issues.some(i => i.code === 'bedLong'));
  assert.ok((await Planner.plan(derive({ x: 100, y: 3000, t: 1, edges: { R: [[50]] } }))).ok);
});

test('estimated springback scales with the bend angle', () => {
  const D = derive({ ...CASES.U, edges: { L: [[50, 90]], R: [[50, 135]] } });
  const [b90, b45] = [D.bends.find(b => b.theta === 90), D.bends.find(b => b.theta === 45)];
  const s = b => Model.springback(D.part, b, b.tool.die.id, b.tool.punch.id).sb;
  near(s(b45) / s(b90), 0.5, 0.01);
});

const dxfText = ents => ['0', 'SECTION', '2', 'ENTITIES', ...ents.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\n');
const dxfLine = (layer, a, b) => ['0', 'LINE', '8', layer, '10', a[0], '20', a[1], '11', b[0], '21', b[1]].map(String);
const rect = (w, h, layer = 'OUTLINE') => [[0, 0], [w, 0], [w, h], [0, h]].map((p, i, A) => dxfLine(layer, p, A[(i + 1) % 4]));

test('DXF: repeated polyline vertex with a bulge gives no NaN', () => {
  const poly = ['0', 'LWPOLYLINE', '8', 'OUTLINE', '90', '5', '70', '1',
    '10', '0', '20', '0', '42', '0.5', '10', '0', '20', '0', '10', '200', '20', '0', '10', '200', '20', '100', '10', '0', '20', '100'];
  const R = DXF.parse(dxfText([poly]));
  assert.ok(R.segs.every(q => [...q.a, ...q.b].every(Number.isFinite)));
  const A = DXF.analyze(R);
  assert.ok(Number.isFinite(A.W) && Number.isFinite(A.H));
});

test('DXF: one diagonal bend line does not rotate the blank', () => {
  const A = DXF.analyze(DXF.parse(dxfText([...rect(200, 1000), dxfLine('BEND_UP', [0, 0], [200, 1000])])));
  near(A.W, 200, 0.01); near(A.H, 1000, 0.01);
  assert.ok(A.warns.includes('diagonal'));
});

// ---------------- load per metre (die, punch, machine ratings) ----------------
test('load per metre: auto die choice avoids an overloaded V8', () => {
  // stainless 2 mm in V8: 68·4/8·650/450 ≈ 49 t/m > V8 rating 40 t/m
  const D = derive({ x: 100, y: 1000, t: 2, material: 'stainless', edges: { L: [[50]], R: [[50]] } });
  assert.ok(D.bends.every(b => b.tool.die.id !== 'v8'), D.bends.map(b => b.tool.die.id).join());
});

test('load per metre: a forced small die fails the step and names a wider one', async () => {
  const C = load(['geom', 'tools', 'model', 'planner']);
  C.Tools.lib.prefs.diePref = 'v8';
  const D = C.Model.derive(part(C.Model, { x: 100, y: 1000, t: 2, material: 'stainless', edges: { R: [[50]] } }));
  const P = await C.Planner.plan(D), st = P.steps[0];
  assert.equal(st.die.id, 'v8'); assert.equal(st.ok, false);
  const i = st.issues.find(x => x.code === 'overLoad' && x.w === 'die');
  assert.ok(i, JSON.stringify(st.issues)); near(i.v, 49.1, 0.1); assert.equal(i.m, 40); assert.equal(i.s, 'V32');
});

test('load per metre: heavy hem flattening is over the machine limit', async () => {
  const P = await Planner.plan(derive({ x: 60, y: 500, t: 2, edges: { R: [[15, 0, 'up', 'hem']] } }));
  const close = P.steps.find(s => s.op.kind === 'close');
  assert.ok(close.issues.some(i => i.code === 'overLoad' && i.w === 'machine'), JSON.stringify(close.issues));
  // a thin hem stays inside every limit
  const ok = await Planner.plan(derive({ x: 60, y: 500, t: 0.9, edges: { R: [[12, 0, 'up', 'hem']] } }));
  assert.ok(ok.steps.every(s => !s.issues.some(i => i.code === 'overLoad')));
});

test('v7 library gets load ratings, edits kept', () => {
  const v7 = JSON.parse(JSON.stringify(Tools.DEFAULT_LIB)); v7.version = 7; v7.machine.tonnage = 160; delete v7.machine.maxTpm;
  for (const x of [...v7.punches, ...v7.dies]) delete x.maxLoad;
  v7.dies.push({ id: 'my12', name: 'V12', kind: 'v', V: 12, angle: 86, height: 40, width: 30, segs: '500', on: true });
  const L = load(['geom', 'tools'], { storage: { 'bend.lib': JSON.stringify(v7) } }).Tools.lib;
  assert.equal(L.version, Tools.DEFAULT_LIB.version);
  assert.equal(L.dies.find(d => d.id === 'v8').maxLoad, 40);
  assert.equal(L.dies.find(d => d.id === 'my12').maxLoad, 70, 'own die gets a default by V');
  assert.equal(L.punches.find(p => p.id === 'hem').maxLoad, 100);
  assert.equal(L.machine.maxTpm, 88); assert.equal(L.machine.tonnage, 160);
});

// ---------------- tools added by hand ----------------
test('added acute die lets the planner make sharp bends', async () => {
  const C = load(['geom', 'tools', 'model', 'planner']), T = C.Tools;
  const mk = a => C.Model.derive(part(C.Model, { x: 40, y: 500, t: 1, edges: { R: [[30, a]] } }));
  assert.equal((await C.Planner.plan(mk(45))).ok, false, '86° dies cannot make 45°');
  const d = T.newTool('v', false); Object.assign(d, { V: 10, angle: 30, height: 50, width: 26 }); d.name = T.autoName(d, false); T.addTool(false, d);
  assert.equal(d.name, 'V10 30°'); assert.equal(d.maxLoad, 70);
  for (const a of [60, 45]) {
    const P = await C.Planner.plan(mk(a)), st = P.steps[0];
    assert.ok(P.ok, a + ': ' + st.issues.map(i => i.code).join());
    assert.equal(st.die.id, d.id); assert.equal(st.punch.kind, 'acute');
  }
  // a right angle still uses the normal 86° tooling
  const P90 = await C.Planner.plan(mk(90));
  assert.notEqual(P90.steps[0].die.id, d.id);
});

test('straight punch: picked when it is the only bending punch, outline is closed', async () => {
  const C = load(['geom', 'tools', 'model', 'planner']), T = C.Tools;
  const s = T.addTool(true, T.newTool('straight', true));
  assert.equal(s.name, 'Straight punch 86° R0.8');
  const o = T.punchShape(s).outline; assert.ok(o.length > 6 && o.every(p => p.every(Number.isFinite)));
  T.lib.punches.forEach(p => { if (p.kind === 'gooseneck' || p.kind === 'acute') p.on = false; });
  const D = C.Model.derive(part(C.Model, { x: 100, y: 500, t: 1, edges: { L: [[25]], R: [[25]] } }));
  assert.ok(D.bends.every(b => b.tool.punch.id === s.id));
  assert.ok((await C.Planner.plan(D)).ok);
});

test('copy and delete tools; the last V die cannot be deleted', () => {
  const T = load(['geom', 'tools']).Tools, L = T.lib;
  const n = L.punches.length, c = T.dupTool(true, 0);
  assert.equal(L.punches.length, n + 1); assert.notEqual(c.id, L.punches[0].id); assert.equal(L.punches[1].id, c.id);
  L.prefs.diePref = 'v32';
  assert.ok(T.delTool(false, L.dies.findIndex(d => d.id === 'v32'))); assert.equal(L.prefs.diePref, 'auto');
  while (L.dies.filter(d => d.kind === 'v').length > 1) assert.ok(T.delTool(false, L.dies.findIndex(d => d.kind === 'v')));
  assert.equal(T.delTool(false, L.dies.findIndex(d => d.kind === 'v')), false);
  assert.ok(T.delTool(false, L.dies.findIndex(d => d.kind === 'offset')), 'non-V dies can go');
});
