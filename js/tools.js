/* Machine, tooling and material library + tool cross-section profiles */
'use strict';
const Tools = (() => {
  const SEG_DEFAULT = '835*4, 300, 200, 100H, 100H, 50, 40, 20, 15, 10';
  const DEFAULT_LIB = {
    version: 8,
    machine: { name: 'LEK NCP175-40', tonnage: 175, length: 4000, bgMax: 600, bgMin: 5, clampW: 70, beamW: 60, holderW: 80, rMax: 150, fingerH: 30, maxTpm: 88 }, // maxTpm: rule of thumb, full tonnage spread over at least half the bed (check the LEK manual)
    punches: [
      { id: 'gn30', name: 'Gooseneck R3.0', kind: 'gooseneck', tipR: 3.0, tipAngle: 86, height: 65, maxLoad: 50, segs: SEG_DEFAULT, on: true },
      { id: 'gn05', name: 'Gooseneck R0.5', kind: 'gooseneck', tipR: 0.5, tipAngle: 86, height: 65, maxLoad: 50, segs: SEG_DEFAULT, on: true },
      { id: 'gn02', name: 'Gooseneck R0.2', kind: 'gooseneck', tipR: 0.2, tipAngle: 86, height: 65, maxLoad: 40, segs: SEG_DEFAULT, on: true },
      { id: 'acute', name: 'Acute punch 30°', kind: 'acute', tipR: 0.2, tipAngle: 30, height: 65, maxLoad: 30, segs: SEG_DEFAULT, on: true },
      { id: 'hem', name: 'Hemming punch (flat)', kind: 'hem', tipR: 0, tipAngle: 180, height: 65, maxLoad: 100, segs: SEG_DEFAULT, on: true },
      { id: 'r20', name: 'Radius punch R20', kind: 'radius', tipR: 20, tipAngle: 180, height: 65, maxLoad: 100, segs: SEG_DEFAULT, on: true },
      { id: 'r25', name: 'Radius punch R25', kind: 'radius', tipR: 25, tipAngle: 180, height: 65, maxLoad: 100, segs: SEG_DEFAULT, on: true },
      { id: 'off', name: 'Offset punch (joggle)', kind: 'offset', tipR: 0, tipAngle: 180, height: 65, maxH: 10, maxLoad: 60, segs: SEG_DEFAULT, on: true },
    ],
    dies: [
      { id: 'v3', name: 'V3', kind: 'v', V: 3, angle: 86, height: 25, width: 15, maxLoad: 20, segs: SEG_DEFAULT, on: true },
      { id: 'v8', name: 'V8', kind: 'v', V: 8, angle: 86, height: 30, width: 22, maxLoad: 40, segs: SEG_DEFAULT, on: true },
      { id: 'v32', name: 'V32', kind: 'v', V: 32, angle: 86, height: 45, width: 52, maxLoad: 100, segs: SEG_DEFAULT, on: true },
      { id: 'v40', name: 'V40', kind: 'v', V: 40, angle: 86, height: 50, width: 64, maxLoad: 100, segs: SEG_DEFAULT, on: true },
      { id: 'v48', name: 'V48', kind: 'v', V: 48, angle: 86, height: 55, width: 76, maxLoad: 100, segs: SEG_DEFAULT, on: true },
      { id: 'v50', name: 'V50', kind: 'v', V: 50, angle: 86, height: 55, width: 80, maxLoad: 100, segs: SEG_DEFAULT, on: true },
      { id: 'v60', name: 'V60', kind: 'v', V: 60, angle: 86, height: 60, width: 96, maxLoad: 100, segs: SEG_DEFAULT, on: true },
      { id: 'r20d', name: 'Radius die R20', kind: 'radius', V: 58, angle: 88, height: 60, width: 90, forPunch: 'r20', maxLoad: 80, segs: SEG_DEFAULT, on: true },
      { id: 'r25d', name: 'Radius die R25', kind: 'radius', V: 70, angle: 88, height: 60, width: 100, forPunch: 'r25', maxLoad: 80, segs: SEG_DEFAULT, on: true },
      { id: 'offd', name: 'Offset die (joggle)', kind: 'offset', V: 10, angle: 90, height: 50, width: 60, forPunch: 'off', maxLoad: 60, segs: SEG_DEFAULT, on: true },
    ],
    materials: {
      steel: { uts: 400, air: 0.16, rho: 7.85, sb: 1.5 },
      galv: { uts: 400, air: 0.16, rho: 7.85, sb: 1.5 },
      stainless: { uts: 650, air: 0.21, rho: 7.93, sb: 3 },
      aluminum: { uts: 230, air: 0.14, rho: 2.7, sb: 2 },
    },
    prefs: { kOverride: null, punchPref: 'auto', diePref: 'auto', tLoad: 5, tPos: 2, tStroke: 3, tFlip: 4, tTurn: 3, tUnload: 3, tSetup: 240, tWalk: 3, cncYMode: 'depth', cncY0: 0, cncH0: 115, cncSpeed: 10, cncMute: 5, cncOpen: 50, cncXoff: 0 },
  };

  // rated load in tonnes per metre. Estimates by tool type until the catalog / die marking value is entered.
  function defLoad(x, isPunch) {
    const d = (DEFAULT_LIB[isPunch ? 'punches' : 'dies']).find(y => y.id === x.id);
    if (d && d.maxLoad) return d.maxLoad;
    if (isPunch) return { gooseneck: 50, straight: 60, acute: 30, hem: 100, radius: 100, offset: 60 }[x.kind] || 50;
    if (x.kind === 'v') return x.V < 6 ? 20 : x.V < 12 ? 40 : x.V < 24 ? 70 : 100;
    return x.kind === 'radius' ? 80 : 60;
  }
  const loadOf = (x, isPunch) => +x.maxLoad > 0 ? +x.maxLoad : defLoad(x, isPunch);

  // ---- tools the user adds by hand: any kind, any size ----
  // punches that air-bend (the planner may pick any of these for a normal bend)
  const BEND_PUNCH = ['gooseneck', 'straight', 'acute'];
  const isBendPunch = p => !!p && BEND_PUNCH.includes(p.kind);
  const PUNCH_KINDS = ['gooseneck', 'straight', 'acute', 'radius', 'hem', 'offset'], DIE_KINDS = ['v', 'radius', 'offset'];
  const KIND_NAME = { gooseneck: 'Gooseneck', straight: 'Straight punch', acute: 'Acute punch', radius: 'Radius punch', hem: 'Hemming punch', offset: 'Offset punch' };
  const r1 = x => Math.round(x * 100) / 100;
  // a readable name from the sizes (the user can rename it)
  function autoName(x, isPunch) {
    if (isPunch) {
      if (x.kind === 'radius') return 'Radius punch R' + r1(+x.tipR);
      if (x.kind === 'acute') return 'Acute ' + r1(+x.tipAngle) + '° R' + r1(+x.tipR);
      if (x.kind === 'gooseneck' || x.kind === 'straight') return KIND_NAME[x.kind] + ' ' + r1(+x.tipAngle) + '° R' + r1(+x.tipR);
      return KIND_NAME[x.kind] || x.kind;
    }
    if (x.kind === 'radius') return 'Radius die V' + r1(+x.V);
    if (x.kind === 'offset') return 'Offset die';
    return 'V' + r1(+x.V) + (Math.abs(+x.angle - 86) > 3 ? ' ' + r1(+x.angle) + '°' : '');
  }
  const uid = p => p + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  function newTool(kind, isPunch) {
    let x;
    if (isPunch) {
      const base = { height: 67, segs: SEG_DEFAULT, on: true };
      x = Object.assign(base, {
        gooseneck: { tipR: 0.8, tipAngle: 86, bodyW: 26, throat: 17 },
        straight: { tipR: 0.8, tipAngle: 86, bodyW: 26 },
        acute: { tipR: 0.2, tipAngle: 30 },
        radius: { tipR: 10, tipAngle: 180 },
        hem: { tipR: 0, tipAngle: 180 },
        offset: { tipR: 0, tipAngle: 180, maxH: 10 },
      }[kind] || {}, { kind });
    } else {
      x = Object.assign({ segs: SEG_DEFAULT, on: true }, {
        v: { V: 12, angle: 86, height: 50, width: 30 },
        radius: { V: 30, angle: 88, height: 60, width: 70, forPunch: (lib.punches.find(p => p.kind === 'radius') || {}).id || '' },
        offset: { V: 10, angle: 90, height: 50, width: 60 },
      }[kind] || {}, { kind });
    }
    x.id = uid(isPunch ? 'p' : 'd');
    x.maxLoad = defLoad(x, isPunch);
    x.name = autoName(x, isPunch);
    return x;
  }
  function addTool(isPunch, x) { lib[isPunch ? 'punches' : 'dies'].push(x); save(); return x; }
  function dupTool(isPunch, i) {
    const list = lib[isPunch ? 'punches' : 'dies'], c = JSON.parse(JSON.stringify(list[i]));
    c.id = uid(isPunch ? 'p' : 'd'); c.name = c.name + ' (2)';
    list.splice(i + 1, 0, c); save(); return c;
  }
  // false when it is the last bending punch / V die (the planner needs one of each)
  function delTool(isPunch, i) {
    const list = lib[isPunch ? 'punches' : 'dies'], x = list[i]; if (!x) return false;
    const need = isPunch ? isBendPunch : (d => d.kind === 'v');
    if (need(x) && list.filter(need).length <= 1) return false;
    list.splice(i, 1);
    const P = lib.prefs;
    if (P.punchPref === x.id) P.punchPref = 'auto';
    if (P.diePref === x.id) P.diePref = 'auto';
    save(); return true;
  }
  // bring an older saved library up to the current version (keeps the user's edits); null if unusable
  function migrate(s) {
    if (!s || !Array.isArray(s.punches) || !Array.isArray(s.dies)) return null;
    if (s.version === 3) { // v4 added the R0.5 punch
      if (!s.punches.some(p => p.id === 'gn05')) {
        const i = s.punches.findIndex(p => p.id === 'gn02');
        s.punches.splice(i < 0 ? s.punches.length : i, 0, JSON.parse(JSON.stringify(DEFAULT_LIB.punches.find(p => p.id === 'gn05'))));
      }
      s.version = 4;
    }
    if (s.version === 4) { // v5 added backgauge finger data (R axis, finger height)
      s.machine = Object.assign({}, DEFAULT_LIB.machine, s.machine);
      s.version = 5;
    }
    if (s.version === 5) { // v6 added the offset (joggle) tool
      for (const [k, id] of [['punches', 'off'], ['dies', 'offd']]) if (!s[k].some(x => x.id === id)) s[k].push(JSON.parse(JSON.stringify(DEFAULT_LIB[k].find(x => x.id === id))));
      s.version = 6;
    }
    if (s.version === 6) { // v7 added the V8 die
      if (!s.dies.some(d => d.id === 'v8')) {
        const i = s.dies.findIndex(d => d.id === 'v3');
        s.dies.splice(i < 0 ? 0 : i + 1, 0, JSON.parse(JSON.stringify(DEFAULT_LIB.dies.find(d => d.id === 'v8'))));
      }
      s.version = 7;
    }
    if (s.version === 7) { // v8 added rated loads per metre (die, punch, machine)
      for (const k of ['punches', 'dies']) for (const x of s[k]) if (x.maxLoad == null) x.maxLoad = defLoad(x, k === 'punches');
      s.version = 8;
    }
    if (s.version !== DEFAULT_LIB.version) return null;
    // always fill settings added later (keeps the user's values)
    s.machine = Object.assign({}, DEFAULT_LIB.machine, s.machine);
    s.prefs = Object.assign({}, DEFAULT_LIB.prefs, s.prefs);
    return s;
  }
  let lib = load();
  function load() {
    try { const s = typeof localStorage === 'undefined' ? null : JSON.parse(localStorage.getItem('bend.lib') || 'null'); const m = migrate(s); if (m) return m; } catch (e) { }
    return JSON.parse(JSON.stringify(DEFAULT_LIB));
  }
  function save() { if (typeof localStorage !== 'undefined') localStorage.setItem('bend.lib', JSON.stringify(lib)); }
  function setLib(l, persist) { lib = migrate(JSON.parse(JSON.stringify(l))) || JSON.parse(JSON.stringify(DEFAULT_LIB)); if (persist) save(); }
  function reset() { lib = JSON.parse(JSON.stringify(DEFAULT_LIB)); save(); }

  function parseSegs(str) {
    const out = [];
    String(str || '').split(/[,;\s]+/).forEach(tok => {
      if (!tok) return;
      const horn = /h/i.test(tok);
      const m = tok.replace(/h/ig, '').split('*');
      const L = parseFloat(m[0]), n = m[1] ? parseInt(m[1]) : 1;
      if (L > 0) for (let i = 0; i < n; i++) out.push({ len: L, horn });
    });
    return out;
  }

  // Punch cross-section in (Y,Z), tip touching origin, body up (+Z). Front (operator) = -Y.
  function punchOutline(p) {
    const H = p.height, R = Math.max(0.05, p.tipR || 0.05);
    const pts = [];
    if (p.kind === 'hem') {
      return [[-25, 0], [25, 0], [25, H], [-25, H]];
    }
    if (p.kind === 'offset') { // stepped face (Z): the back side is higher by the offset
      const s = Math.min(+p.jogH || 4, H - 10);
      return [[-15, 0], [0, 0], [s, s], [15 + s, s], [15 + s, H], [-15, H]];
    }
    if (p.kind === 'radius') {
      const n = 14;
      for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI; pts.push([R * Math.sin(a), R - R * Math.cos(a)]); }
      // a from -90..90 makes half circle bottom: (−R,R) -> (0,0) -> (R,R)
      pts.push([R, H]); pts.push([-R, H]);
      return pts;
    }
    const h = G.rad(p.tipAngle / 2);
    const span = Math.PI / 2 - h; // arc covers ±span
    const n = 6;
    for (let i = 0; i <= n; i++) { const a = -span + (i / n) * 2 * span; pts.push([R * Math.sin(a), R - R * Math.cos(a)]); }
    const end = pts[pts.length - 1];
    if (p.kind === 'acute') {
      const zw = end[1] + (7 - end[0]) / Math.tan(h);
      pts.push([7, zw]); pts.push([13, Math.max(zw + 10, H * 0.7)]); pts.push([13, H]);
      pts.push([-13, H]); pts.push([-13, Math.max(zw + 10, H * 0.7)]); pts.push([-7, zw]);
      return pts;
    }
    if (p.kind === 'straight') { // standard straight punch: flanks at the tip angle, then a straight body
      const bw = Math.max(10, +p.bodyW || 26) / 2;
      const zb = end[1] + Math.max(0, bw - end[0]) / Math.tan(h);
      pts.push([bw, Math.min(zb, H - 2)]); pts.push([bw, H]); pts.push([-bw, H]); pts.push([-bw, Math.min(zb, H - 2)]);
      return pts;
    }
    // gooseneck: neck recess (throat) on the front (-Y) side. Editable: body width, throat depth, throat bottom/top height
    const g = gooseDims(p), bw = g.bodyW / 2, thrY = g.throat - bw;
    const z9 = end[1] + (9 - end[0]) / Math.tan(h);
    const z0 = Math.max(z9 + 12, g.throatZ0), z1 = Math.max(z0 + 4, g.throatZ1);
    pts.push([9, z9]); pts.push([bw, z9 + 10]); pts.push([bw, H]);
    pts.push([-bw, H]); pts.push([-bw, Math.min(H - 2, z1 + 0.16 * H)]);
    pts.push([thrY, z1]); pts.push([thrY, z0]);
    pts.push([-10, Math.min(z0 - 2, Math.max(z9 + 5, H * 0.24))]); pts.push([-9, z9]);
    return pts;
  }
  // gooseneck dimensions with defaults (old libraries have none of these fields)
  function gooseDims(p) {
    const H = p.height;
    return {
      bodyW: Math.max(20, +p.bodyW || 26), throat: Math.max(14, +p.throat || 17),
      throatZ0: +p.throatZ0 || Math.round(H * 0.38 * 10) / 10, throatZ1: +p.throatZ1 || Math.round(H * 0.62 * 10) / 10,
    };
  }
  // Die: two convex shoulders, top at z=0, groove centered at y=0
  function dieParts(d) {
    if (d.kind === 'offset') { // stepped top matching the offset punch
      const W = Math.max(d.width, 40), Hd = d.height, s = Math.min(+d.jogH || 4, Hd - 5);
      const left = [[-W / 2, 0], [0, 0], [0, -Hd], [-W / 2, -Hd]], right = [[0, 0], [s, s], [W / 2, s], [W / 2, -Hd], [0, -Hd]];
      return { convex: [left, right], outline: [[-W / 2, 0], [0, 0], [s, s], [W / 2, s], [W / 2, -Hd], [-W / 2, -Hd]], W, Hd };
    }
    const V = d.V, W = Math.max(d.width, V + 8), Hd = d.height;
    const dv = Math.min(Hd - 4, (V / 2) / Math.tan(G.rad(d.angle / 2)));
    const right = [[0, -dv], [V / 2, 0], [W / 2, 0], [W / 2, -Hd], [0, -Hd]];
    const left = right.map(p => [-p[0], p[1]]).reverse();
    const outline = [[-W / 2, 0], [-V / 2, 0], [0, -dv], [V / 2, 0], [W / 2, 0], [W / 2, -Hd], [-W / 2, -Hd]];
    return { convex: [right, left], outline, W, Hd };
  }
  const cache = new Map();
  function punchShape(p) {
    const key = 'p' + JSON.stringify(p);
    if (!cache.has(key)) { const o = punchOutline(p); cache.set(key, { outline: o, convex: G.triangulate(o) }); }
    return cache.get(key);
  }
  function dieShape(d) {
    const key = 'd' + JSON.stringify(d);
    if (!cache.has(key)) cache.set(key, dieParts(d));
    return cache.get(key);
  }
  // Static machine obstacles in YZ relative to punch top (H) and die bottom (-Hd)
  function machineBoxes(H, Hd) {
    const m = lib.machine;
    const box = (y0, y1, z0, z1) => [[y0, z0], [y1, z0], [y1, z1], [y0, z1]];
    return {
      upper: [box(-m.clampW / 2, m.clampW / 2, H, H + 110), box(-m.beamW / 2, m.beamW / 2, H + 110, H + 900)],
      lower: [box(-m.holderW / 2, m.holderW / 2, -Hd - 70, -Hd), box(-m.beamW / 2 - 10, m.beamW / 2 + 10, -Hd - 900, -Hd - 70)],
    };
  }
  // ---- shop calibration: measured test bends (per material, thickness, die, punch) ----
  let cal = loadCal();
  function loadCal() {
    try { const c = typeof localStorage === 'undefined' ? null : JSON.parse(localStorage.getItem('bend.cal') || 'null'); return Array.isArray(c) ? c : []; } catch (e) { return []; }
  }
  function saveCal() { if (typeof localStorage !== 'undefined') localStorage.setItem('bend.cal', JSON.stringify(cal)); }
  function setCal(c, persist) { cal = Array.isArray(c) ? JSON.parse(JSON.stringify(c)) : []; if (persist) saveCal(); }
  function addCal(s) { cal.push(Object.assign({ at: Date.now() }, s)); saveCal(); }
  function delCal(i) { cal.splice(i, 1); saveCal(); }
  // averaged calibration for a tool combination; the exact punch wins, else any punch on the same die
  function calFor(material, t, dieId, punchId) {
    const m = cal.filter(c => c.material === material && Math.abs(c.t - t) <= 0.03 && c.die === dieId);
    if (!m.length) return null;
    const exact = m.filter(c => c.punch === punchId), use = exact.length ? exact : m;
    const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
    const kS = use.filter(c => c.K != null && isFinite(c.K)), sS = use.filter(c => c.sbr != null && isFinite(c.sbr)).slice(-5);
    if (!kS.length && !sS.length) return null;
    return { K: avg(kS.map(c => c.K)), r: avg(kS.map(c => c.r)), sbr: avg(sS.map(c => c.sbr)), nK: kS.length, nSb: sS.length, exact: exact.length > 0 };
  }
  const mat = name => lib.materials[name] || lib.materials.steel;
  const punches = () => lib.punches.filter(p => p.on);
  const dies = () => lib.dies.filter(d => d.on);
  const byId = id => lib.punches.find(p => p.id === id) || lib.dies.find(d => d.id === id);
  return { loadOf, defLoad, isBendPunch, PUNCH_KINDS, DIE_KINDS, newTool, addTool, dupTool, delTool, autoName, get lib() { return lib; }, get cal() { return cal; }, setCal, addCal, delCal, calFor, gooseDims, save, reset, setLib, migrate, parseSegs, punchShape, dieShape, machineBoxes, mat, punches, dies, byId, DEFAULT_LIB };
})();
