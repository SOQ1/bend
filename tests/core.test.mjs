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
