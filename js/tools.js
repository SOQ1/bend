/* Machine, tooling and material library + tool cross-section profiles */
'use strict';
const Tools = (() => {
  const SEG_DEFAULT = '835*4, 300, 200, 100H, 100H, 50, 40, 20, 15, 10';
  const DEFAULT_LIB = {
    version: 4,
    machine: { name: 'LEK NCP175-40', tonnage: 175, length: 4000, bgMax: 600, bgMin: 5, clampW: 70, beamW: 60, holderW: 80 },
    punches: [
      { id: 'gn30', name: 'Gooseneck R3.0', kind: 'gooseneck', tipR: 3.0, tipAngle: 86, height: 65, segs: SEG_DEFAULT, on: true },
      { id: 'gn05', name: 'Gooseneck R0.5', kind: 'gooseneck', tipR: 0.5, tipAngle: 86, height: 65, segs: SEG_DEFAULT, on: true },
      { id: 'gn02', name: 'Gooseneck R0.2', kind: 'gooseneck', tipR: 0.2, tipAngle: 86, height: 65, segs: SEG_DEFAULT, on: true },
      { id: 'acute', name: 'Acute punch 30°', kind: 'acute', tipR: 0.2, tipAngle: 30, height: 65, segs: SEG_DEFAULT, on: true },
      { id: 'hem', name: 'Hemming punch (flat)', kind: 'hem', tipR: 0, tipAngle: 180, height: 65, segs: SEG_DEFAULT, on: true },
      { id: 'r20', name: 'Radius punch R20', kind: 'radius', tipR: 20, tipAngle: 180, height: 65, segs: SEG_DEFAULT, on: true },
      { id: 'r25', name: 'Radius punch R25', kind: 'radius', tipR: 25, tipAngle: 180, height: 65, segs: SEG_DEFAULT, on: true },
    ],
    dies: [
      { id: 'v3', name: 'V3', kind: 'v', V: 3, angle: 86, height: 25, width: 15, segs: SEG_DEFAULT, on: true },
      { id: 'v32', name: 'V32', kind: 'v', V: 32, angle: 86, height: 45, width: 52, segs: SEG_DEFAULT, on: true },
      { id: 'v40', name: 'V40', kind: 'v', V: 40, angle: 86, height: 50, width: 64, segs: SEG_DEFAULT, on: true },
      { id: 'v48', name: 'V48', kind: 'v', V: 48, angle: 86, height: 55, width: 76, segs: SEG_DEFAULT, on: true },
      { id: 'v50', name: 'V50', kind: 'v', V: 50, angle: 86, height: 55, width: 80, segs: SEG_DEFAULT, on: true },
      { id: 'v60', name: 'V60', kind: 'v', V: 60, angle: 86, height: 60, width: 96, segs: SEG_DEFAULT, on: true },
      { id: 'r20d', name: 'Radius die R20', kind: 'radius', V: 58, angle: 88, height: 60, width: 90, forPunch: 'r20', segs: SEG_DEFAULT, on: true },
      { id: 'r25d', name: 'Radius die R25', kind: 'radius', V: 70, angle: 88, height: 60, width: 100, forPunch: 'r25', segs: SEG_DEFAULT, on: true },
    ],
    materials: {
      steel: { uts: 400, air: 0.16, rho: 7.85, sb: 1.5 },
      galv: { uts: 400, air: 0.16, rho: 7.85, sb: 1.5 },
      stainless: { uts: 650, air: 0.21, rho: 7.93, sb: 3 },
      aluminum: { uts: 230, air: 0.14, rho: 2.7, sb: 2 },
    },
    prefs: { kOverride: null, punchPref: 'auto', diePref: 'auto' },
  };

  // bring an older saved library up to the current version (keeps the user's edits); null if unusable
  function migrate(s) {
    if (!s || !Array.isArray(s.punches) || !Array.isArray(s.dies)) return null;
    if (s.version === DEFAULT_LIB.version) return s;
    if (s.version === 3) { // v4 added the R0.5 punch
      if (!s.punches.some(p => p.id === 'gn05')) {
        const i = s.punches.findIndex(p => p.id === 'gn02');
        s.punches.splice(i < 0 ? s.punches.length : i, 0, JSON.parse(JSON.stringify(DEFAULT_LIB.punches.find(p => p.id === 'gn05'))));
      }
      s.version = DEFAULT_LIB.version; return s;
    }
    return null;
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
    // gooseneck: neck recess on the front (-Y) side
    const z9 = end[1] + (9 - end[0]) / Math.tan(h);
    pts.push([9, z9]); pts.push([13, z9 + 10]); pts.push([13, H]);
    pts.push([-13, H]); pts.push([-13, H * 0.78]);
    pts.push([4, H * 0.62]); pts.push([4, Math.max(z9 + 12, H * 0.38)]);
    pts.push([-10, Math.max(z9 + 5, H * 0.24)]); pts.push([-9, z9]);
    return pts;
  }
  // Die: two convex shoulders, top at z=0, groove centered at y=0
  function dieParts(d) {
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
  const mat = name => lib.materials[name] || lib.materials.steel;
  const punches = () => lib.punches.filter(p => p.on);
  const dies = () => lib.dies.filter(d => d.on);
  const byId = id => lib.punches.find(p => p.id === id) || lib.dies.find(d => d.id === id);
  return { get lib() { return lib; }, save, reset, setLib, migrate, parseSegs, punchShape, dieShape, machineBoxes, mat, punches, dies, byId, DEFAULT_LIB };
})();
