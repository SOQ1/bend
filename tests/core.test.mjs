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
  near(derive(CASES.U).flat.w, 197.020, 0.01);
  near(derive(CASES.Z135).flat.w, 135.025, 0.01);
  near(derive(CASES.Hem).flat.w, 108.749, 0.01);
  near(derive(CASES.Tray).flat.w, 457.020, 0.01);
  near(derive(CASES.Tray).flat.h, 357.020, 0.01);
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
  assert.equal(L.punches.map(p => p.id).join(','), 'gn30,gn05,gn02');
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

test('v4 library gets finger data added', () => {
  const v4 = JSON.parse(JSON.stringify(Tools.DEFAULT_LIB)); v4.version = 4; delete v4.machine.rMax; delete v4.machine.fingerH; v4.machine.tonnage = 160;
  const L = load(['geom', 'tools'], { storage: { 'bend.lib': JSON.stringify(v4) } }).Tools.lib;
  assert.equal(L.version, 5);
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
