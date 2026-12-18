/* Bend sequence planner: machine placement, tooling fit, collision checks, beam search */
'use strict';
const Planner = (() => {
  const TOL = 0.35;          // mm penetration allowed (contact)
  const CLEAR = 1.0;         // mm clearance between punch end and part walls

  function makeOps(D) {
    const ops = [];
    for (const b of D.bends) {
      if (b.type === 'hem') {
        const die = b.tool.die;
        const pre = G.clamp(180 - die.angle - 1, 30, 150);
        ops.push({ id: b.id + 'p', bend: b, kind: 'pre', target: pre });
        ops.push({ id: b.id + 'c', bend: b, kind: 'close', target: b.theta, dep: b.id + 'p', from: pre });
      } else if (b.jog && b.jog.one) {
        // short joggle: both bends in one hit with an offset tool
        if (b.sub === '') ops.push({ id: b.id + 'J', bend: b, bend2: D.bends.find(x => x.id === b.jog.pair), kind: 'jog', target: b.theta });
      } else ops.push({ id: b.id, bend: b, kind: 'bend', target: b.theta });
    }
    return ops;
  }
  // bend angles after an op (a joggle op bends two)
  function applyOp(state, op) {
    const s = Object.assign({}, state, { [op.bend.id]: Math.max(state[op.bend.id] || 0, op.target) });
    if (op.bend2) s[op.bend2.id] = Math.max(state[op.bend2.id] || 0, op.target);
    return s;
  }
  const angWith = (state, op, g) => { const a = Object.assign({}, state, { [op.bend.id]: g }); if (op.bend2) a[op.bend2.id] = g; return a; };

  // candidate {punch, st} for an op; st = station index in staged-tooling mode, else null
  function punchCands(D, op) {
    const b = op.bend, P = Model.availTools(D.part).P, ST = Model.stationsOf(D.part);
    if (ST) {
      const fits = p => op.kind === 'close' ? p.kind === 'hem' : op.kind === 'jog' ? p.kind === 'offset' : b.type === 'radius' ? p.kind === 'radius'
        : Tools.isBendPunch(p) && tipFits(p, b.tool.die) && angFits(p.tipAngle, b);
      const out = [];
      ST.forEach((s, i) => { const p = Tools.byId(s.punch); if (p && s.die === b.tool.die.id && fits(p)) out.push({ punch: p, st: i }); });
      out.sort((x, y) => (y.st === b.tool.station) - (x.st === b.tool.station));
      if (out.length) return out;
      const hem = Tools.punches().find(p => p.kind === 'hem');
      const off = Tools.punches().find(p => p.kind === 'offset');
      return [{ punch: op.kind === 'close' && hem ? hem : op.kind === 'jog' && off ? off : b.tool.punch, st: -1 }];
    }
    if (op.kind === 'close') { const h = P.find(p => p.kind === 'hem'); return [{ punch: h || b.tool.punch, st: null }]; }
    if (op.kind === 'jog') return [{ punch: b.tool.punch, st: null }];
    if (b.type === 'radius') return [{ punch: b.tool.punch, st: null }];
    const list = [b.tool.punch];
    if (Model.toolPref(D.part, b.id).punchPref === 'auto') {
      // every other bending punch that fits the V and the angle: goosenecks first, then straight, then acute
      const order = { gooseneck: 0, straight: 1, acute: 2 };
      P.filter(p => Tools.isBendPunch(p) && p !== b.tool.punch && tipFits(p, b.tool.die) && angFits(p.tipAngle, b))
        .sort((x, y) => order[x.kind] - order[y.kind] || Math.abs(x.tipR - b.tool.punch.tipR) - Math.abs(y.tipR - b.tool.punch.tipR))
        .forEach(p => list.push(p));
    }
    return list.map(p => ({ punch: p, st: null }));
  }

  const zTip = (b, die, gDeg, t) => {
    const g = G.rad(Math.min(gDeg, 178)), h = g / 2;
    if (g < 1e-3) return t;
    const Ro = b.Lb / g + (0.5 - b.K) * t + t / 2; // current outer radius (matches Model.chainProfile)
    return -(die.V / 2) * Math.tan(h) + Ro * (1 / Math.cos(h) - 1) + t;
  };

  // placement transform of whole part for op at bend angle g (deg)
  function pose(D, op, angAll, place) {
    const b = op.bend, die = b.tool.die, t = D.t;
    const geo = Model.geometry(D, angAll);
    const F = Model.bendFrame(D, b, geo.prof, angAll);
    let R, tz, P;
    if (op.kind === 'jog') { // offset tool: the base stays flat on the die, only the flange is shifted
      const X = F.aB, Y = F.uj, Z = F.m0;
      P = G.madd(F.S3, F.m0, -t / 2);
      return { T: { R: [X, Y, Z], t: [-G.dot(X, P), -G.dot(Y, P), -G.dot(Z, P)] }, geo, F, zTip: t };
    }
    if (op.kind === 'close') {
      const X = F.aB, Y = F.uj, Z = F.m0;
      R = [X, Y, Z];
      P = G.madd(F.S3, F.m0, -t / 2);
      const yoff = Math.max(die.V / 2 + 2, 5);
      const tt = [-G.dot(X, P), -G.dot(Y, P) + yoff, -G.dot(Z, P)];
      return { T: { R, t: tt }, geo, F };
    }
    const g = F.g;
    let X = F.aB, Y = G.rot(F.uj, F.aB, g / 2), Z = G.rot(F.m0, F.aB, g / 2);
    if (place === 'front') { X = G.mul(X, -1); Y = G.mul(Y, -1); }
    R = [X, Y, Z]; P = F.P;
    tz = zTip(b, die, G.deg(g), t);
    return { T: { R, t: [-G.dot(X, P), -G.dot(Y, P), -G.dot(Z, P) + tz] }, geo, F, zTip: tz };
  }

  function xform(geo, T) {
    return geo.pieces.map(pc => {
      const c = pc.c.map(p => G.tApply(T, p));
      let x0 = Infinity, x1 = -Infinity;
      for (const p of c) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; }
      const yz = G.hull(c.map(p => [p[1], p[2]]));
      return { pc, c, x0, x1, yz, bb: G.bbox2(yz) };
    });
  }

  // cross-section of a piece cut to the tool length [xa, xb] (angled flanges only partly overlap a tool)
  function clipYZ(e, xa, xb) {
    if (e.x0 >= xa - 1e-9 && e.x1 <= xb + 1e-9) return e;
    const c = e.c, pts = [];
    for (const p of c) if (p[0] >= xa && p[0] <= xb) pts.push([p[1], p[2]]);
    for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
      const p = c[i], q = c[j], dx = q[0] - p[0]; if (Math.abs(dx) < 1e-12) continue;
      for (const xc of [xa, xb]) { const s = (xc - p[0]) / dx; if (s > 0 && s < 1) pts.push([p[1] + (q[1] - p[1]) * s, p[2] + (q[2] - p[2]) * s]); }
    }
    if (pts.length < 3) return null;
    const yz = G.hull(pts);
    return yz.length >= 3 ? { yz, bb: G.bbox2(yz) } : null;
  }

  const polyBB = new WeakMap(); // tool polygon -> its box (polygons are not changed after they are built)
  function hitDepth(yz, bb, polys, dy, dz) {
    let worst = 0;
    dy = dy || 0; dz = dz || 0;
    for (const poly of polys) {
      let pb = polyBB.get(poly); if (!pb) { pb = G.bbox2(poly); polyBB.set(poly, pb); }
      if (bb[2] < pb[0] + dy || bb[0] > pb[2] + dy || bb[3] < pb[1] + dz || bb[1] > pb[3] + dz) continue;
      const P = (dy || dz) ? poly.map(p => [p[0] + dy, p[1] + dz]) : poly;
      const d = G.satDepth(yz, P);
      if (d > worst) worst = d;
    }
    return worst;
  }

  const isZone = (pc, b) => pc.chain === b.edge && pc.reg === b.idx + 0.5;
  const isMoving = (pc, b) => pc.chain === b.edge && pc.reg > b.idx + 0.5;

  // ------ evaluate one op from a given state ------
  function evalOp(D, op, state, punch, place, st) {
    const b = op.bend, die = b.tool.die, t = D.t, M = Tools.lib.machine;
    const ps = Tools.punchShape(punch), ds = Tools.dieShape(die);
    const ch = D.chains[b.edge], H = punch.height, len = ch.blen;
    const jog = op.kind === 'jog';
    const res = { op, punch, die, place, ok: true, issues: [], cost: 0 };
    // staged tooling: the station limits the usable tool length
    const ST = Model.stationsOf(D.part);
    let stn = null;
    if (ST) {
      res.station = st != null ? st : -1; stn = res.station >= 0 ? ST[res.station] : null;
      if (!stn) { res.ok = false; res.issues.push({ code: 'noStation' }); }
      else if (Model.stationLayout(D.part, M.length).over) { res.ok = false; res.issues.push({ code: 'bedOver', v: Math.round(Model.stationLayout(D.part, M.length).total) }); }
      else if (len > (+stn.len || 0) + 1) { res.ok = false; res.issues.push({ code: 'stationShort', v: G.r1(+stn.len || 0), L: G.r1(len) }); }
    }
    const angAt = g => angWith(state, op, g);

    // gauge at start
    const g0 = op.kind === 'close' ? op.from : 0;
    const p0 = pose(D, op, angAt(g0), place);
    const X0 = xform(p0.geo, p0.T);
    if (op.kind !== 'close') {
      // backgauge finger: face from R to R+fh above the die top. Gauge on the backmost point the face can reach.
      const rMax = M.rMax != null ? M.rMax : 150, fh = M.fingerH || 30;
      let face = null, back = null, gxAll = -Infinity;
      for (const e of X0) for (const p of e.c) {
        if (p[1] > gxAll) gxAll = p[1];
        if (p[2] <= -1) continue;
        if (!back || p[1] > back[1]) back = p;
        if (p[2] < fh && (!face || p[1] > face[1])) face = p;
      }
      if (face && (!back || back[1] <= face[1] + 0.5)) { res.gauge = face[1]; res.R = 0; }
      else if (back) {
        res.gauge = back[1]; res.R = G.clamp(back[2] - fh / 2, 0, rMax);
        if (back[2] > rMax + fh) res.issues.push({ code: 'gaugeHigh', v: G.r1(back[2]) });
      } else { res.gauge = gxAll; res.R = 0; }
      // finger positions (Z1/Z2) along the edge that touches the gauge, from the bend centre
      let x0 = Infinity, x1 = -Infinity;
      const touch = []; // stretches of material at the gauge (tabs leave gaps)
      for (const e of X0) {
        let a0 = Infinity, a1 = -Infinity;
        for (const p of e.c) if (p[1] > res.gauge - 0.6 && p[2] > -1) { a0 = Math.min(a0, p[0]); a1 = Math.max(a1, p[0]); }
        if (isFinite(a0)) { touch.push([e.x0, e.x1]); x0 = Math.min(x0, a0); x1 = Math.max(x1, a1); }
      }
      if (isFinite(x0)) {
        const w = x1 - x0;
        const onPart = x => touch.some(iv => x >= iv[0] - 0.5 && x <= iv[1] + 0.5);
        const snap = x => { if (onPart(x)) return x; let best = x, bd = Infinity; for (const iv of touch) { const c = (iv[0] + iv[1]) / 2, dd = Math.abs(c - x); if (dd < bd) { bd = dd; best = c; } } return best; };
        if (w >= 80) {
          const m = Math.min(w * 0.25, 300); res.fingers = [snap(x0 + m), snap(x1 - m)];
          if (Math.abs(res.fingers[1] - res.fingers[0]) < 40) { res.fingers = [res.fingers[0]]; res.issues.push({ code: 'oneFinger', v: G.r1(w) }); }
        }
        else { res.fingers = [(x0 + x1) / 2]; res.issues.push({ code: 'oneFinger', v: G.r1(w) }); }
      }
      // sheet sticking far out toward the operator needs support
      let yMin = Infinity; for (const e of X0) for (const p of e.c) yMin = Math.min(yMin, p[1]);
      if (yMin < -800) res.issues.push({ code: 'sheetSupport', v: G.r1(-yMin) });
      if (res.gauge > M.bgMax) { res.ok = false; res.issues.push({ code: 'gaugeFar', v: G.r1(res.gauge) }); }
      if (res.gauge < die.V * 0.6) res.issues.push({ code: 'flangeShort', v: G.r1(res.gauge) });
    }
    res.T0 = p0.T;

    // punch / die length
    const L = len;
    const segs = Tools.parseSegs(punch.segs);
    const total = segs.reduce((s, x) => s + x.len, 0);
    // obstacles for punch at final pose
    const gF = op.target;
    const pF = pose(D, op, angAt(gF), place);
    const XF = xform(pF.geo, pF.T);
    const pz = op.kind === 'close' ? topOfMoving(XF, b) : pF.zTip;
    res.zTipF = pz;
    const b0 = -L / 2, b1 = L / 2;
    let f0 = -Infinity, f1 = Infinity, hard = false;
    for (const e of XF) {
      if (jog) break; // offset tool: punch and die are a matched pair, the part sits between them
      if (isZone(e.pc, b)) continue;
      if (op.kind === 'close' && (isMoving(e.pc, b))) continue;
      const d = hitDepth(e.yz, e.bb, ps.convex, 0, pz);
      if (d <= TOL) continue;
      if (e.x1 <= b0 + 0.5) f0 = Math.max(f0, e.x1);
      else if (e.x0 >= b1 - 0.5) f1 = Math.min(f1, e.x0);
      else hard = true;
    }
    // the bend can't be longer than the machine (punch segments may add up to more than the bed)
    const bedL = +M.length || 4000;
    if (L > bedL + 0.5) { res.ok = false; res.issues.push({ code: 'bedLong', v: G.r1(L), m: bedL }); }
    const maxLen = Math.min(total, bedL, f1 - f0 - 2 * CLEAR, stn ? +stn.len || 0 : Infinity);
    let fit = G.segFit(segs, L, maxLen, L);
    // walls at the bend ends: a punch slightly shorter than the bend (within the corner zone) is normal
    if (!fit) fit = G.segFit(segs, L - 2 * (b.r + t) - 2 * CLEAR - 1, maxLen, L);
    if (!fit) {
      fit = G.segFit(segs, Math.min(L, maxLen) * 0.85, maxLen, L);
      if (fit) res.issues.push({ code: 'punchShort', v: G.r1(fit.sum), L: G.r1(L) });
    }
    if (!fit) { res.ok = false; res.issues.push({ code: 'punchNoFit', v: G.r1(Math.max(0, maxLen)) }); fit = { sum: Math.min(L, total), parts: [] }; }
    let c0 = -fit.sum / 2;
    if (isFinite(f0)) c0 = Math.max(c0, f0 + CLEAR);
    if (isFinite(f1)) c0 = Math.min(c0, f1 - CLEAR - fit.sum);
    res.punchSegs = fit; res.punchX = [c0, c0 + fit.sum];
    const dsegs = Tools.parseSegs(die.segs);
    const dMax = Math.min(dsegs.reduce((s, x) => s + x.len, 0), stn ? +stn.len || 0 : Infinity);
    // flanges on angled edges lie just past the bend ends: there the die must not stick out (die <= bend, ends within the corner zone)
    const angled = (D.keys || []).some(k => k.length === 2);
    const dfit = (angled && G.segFit(dsegs, Math.max(1, L - 2 * (b.r + t) - 2 * CLEAR - 1), Math.min(L, dMax), L)) || G.segFit(dsegs, Math.min(L, dMax), dMax, L) || { sum: Math.min(L, dMax), parts: [] };
    res.dieSegs = dfit; res.dieX = [-dfit.sum / 2, dfit.sum / 2];
    if (hard) { res.ok = false; res.issues.push({ code: 'hitPunch' }); }
    if (jog) {
      if (punch.kind !== 'offset') { res.ok = false; res.issues.push({ code: 'noOffsetTool' }); }
      else if (b.jog.H > (+punch.maxH || 10) + 0.01) { res.ok = false; res.issues.push({ code: 'jogHigh', v: G.r1(b.jog.H), m: +punch.maxH || 10 }); }
      else res.issues.push({ code: 'jogOne', v: G.r1(b.jog.H) });
    }
    if (op.kind === 'close' && b.hem === 'open') res.issues.push({ code: 'hemSpacer', v: G.r1(2 * b.r) });
    if (op.kind === 'close' && b.hem === 'roll') res.issues.push({ code: 'rollTool', v: G.r1(b.r) });
    if (op.kind === 'close' && b.hem === 'tear') res.issues.push({ code: 'tearTool', v: G.r1(2 * b.r) });

    // collision samples
    const mb = Tools.machineBoxes(0, ds.Hd);
    const samples = op.kind === 'close' ? [1] : [0.5, 1];
    for (const s of samples) {
      let X = XF;
      if (s !== 1) { const pm = pose(D, op, angAt(g0 + (gF - g0) * s), place); X = xform(pm.geo, pm.T); }
      const zt = s === 1 || jog ? pz : zTip(b, die, g0 + (gF - g0) * s, t);
      for (const e of X) {
        if (isZone(e.pc, b)) continue;
        if (jog && e.pc.chain === b.edge && e.pc.reg >= b.idx + 0.5 && e.pc.reg <= b.idx + 1.5) continue; // inside the offset tool
        const inP = e.x1 > res.punchX[0] && e.x0 < res.punchX[1];
        const inD = e.x1 > res.dieX[0] && e.x0 < res.dieX[1];
        const moving = isMoving(e.pc, b);
        if (inP && !(op.kind === 'close' && moving)) {
          const cp = jog ? null : clipYZ(e, res.punchX[0], res.punchX[1]);
          if (cp && hitDepth(cp.yz, cp.bb, ps.convex, 0, zt) > TOL) addHit(res, 'hitPunch', e);
          if (hitDepth(e.yz, e.bb, mb.upper, 0, zt + H) > TOL) addHit(res, 'hitRam', e);
        }
        const cd = !jog && !(op.kind === 'close' && b.hem === 'roll') && inD ? clipYZ(e, res.dieX[0], res.dieX[1]) : null;
        if (cd && hitDepth(cd.yz, cd.bb, ds.convex, 0, 0) > TOL + (op.kind === 'close' ? 0.2 : 0)) addHit(res, 'hitDie', e);
        if (hitDepth(e.yz, e.bb, mb.lower, 0, 0) > TOL) addHit(res, 'hitTable', e);
      }
    }
    // force
    const mat = Tools.mat(D.part.material), Lm = ch.mlen / 1000; // only the tabs take force
    let tpm = 68 * t * t / die.V * (mat.uts / 450);
    if (op.kind === 'close') tpm = 56.7 * t * mat.uts / 450;
    if (jog) tpm = 25 * t * mat.uts / 450;
    if (b.type === 'radius') tpm *= 1.3;
    res.force = tpm * Lm; res.tpm = tpm;
    if (res.force > M.tonnage) { res.ok = false; res.issues.push({ code: 'overForce', v: G.r1(res.force) }); }
    // load per metre: a short heavy bend can break a small die, the punch or overload the middle of the beam
    // far below the total tonnage. (Hem flattening bears on the flat top of the die, so the V rating does not apply.)
    for (const issue of loadIssues(D, tpm, punch, op.kind === 'close' ? null : die)) { res.ok = false; res.issues.push(issue); }
    // cost
    res.cost += place === 'front' ? 2 : 0;
    res.cost += (res.gauge || 0) / 400;
    res.cost += res.issues.filter(i => i.code === 'punchShort' || i.code === 'flangeShort').length * 6;
    if (punch !== b.tool.punch) res.cost += 3;
    return res;
  }
  // force per metre for this sheet in a V die (t/m), the formula used above
  const tpmIn = (D, V) => 68 * D.t * D.t / V * (Tools.mat(D.part.material).uts / 450);
  function loadIssues(D, tpm, punch, die) {
    const out = [], M = Tools.lib.machine, over = (w, lim) => out.push({ code: 'overLoad', v: G.r1(tpm), m: G.r1(lim), w });
    if (die && tpm > Tools.loadOf(die, false) + 1e-6) over('die', Tools.loadOf(die, false));
    if (tpm > Tools.loadOf(punch, true) + 1e-6) over('punch', Tools.loadOf(punch, true));
    if (+M.maxTpm > 0 && tpm > +M.maxTpm + 1e-6) over('machine', +M.maxTpm);
    // a wider V needs less force: name the smallest one that stays inside every limit
    if (out.length && die && die.kind === 'v') {
      const alt = Model.availTools(D.part).Dz.filter(d => d.kind === 'v' && d.V > die.V).sort((a, b) => a.V - b.V)
        .find(d => { const q = tpmIn(D, d.V); return q <= Tools.loadOf(d, false) && q <= Tools.loadOf(punch, true) && (!(+M.maxTpm > 0) || q <= +M.maxTpm); });
      if (alt) out.forEach(o => { o.s = alt.name; });
    }
    return out;
  }
  function addHit(res, code, e) {
    res.ok = false;
    if (!res.issues.some(i => i.code === code)) res.issues.push({ code });
    (res.hits = res.hits || []).push(e.pc);
  }
  function topOfMoving(X, b) {
    let z = -Infinity;
    for (const e of X) if (isMoving(e.pc, b) || isZone(e.pc, b)) for (const p of e.c) if (p[2] > z) z = p[2];
    return z;
  }

  // base orientation for handling description
  function handling(prev, T) {
    const Zb = G.tDir(T, [0, 0, 1]), Xb = G.tDir(T, [1, 0, 0]);
    const out = { Zb, Xb, flip: false, turn: 0 };
    if (!prev) return out;
    if (G.dot(prev.Zb, Zb) < -0.5) out.flip = true;
    // turn on the table: angle between the old and new base X axis (angled edges give e.g. 45°)
    const dx = G.clamp(G.dot(prev.Xb, Xb), -1, 1), a = Math.round(G.deg(Math.acos(dx)) / 5) * 5;
    out.turn = a <= 15 ? 0 : a >= 165 ? 180 : a >= 80 && a <= 100 ? 90 : a;
    if (out.flip && out.turn === 180) { out.turn = 0; out.endFlip = true; }
    return out;
  }

  // ------ beam search ------
  async function plan(D, onProgress, order) {
    const ops = makeOps(D);
    const N = ops.length;
    // fixed order (user changed a step's tool): only re-evaluate tools, keep the sequence
    if (order && (order.length !== N || !order.every(id => ops.some(o => o.id === id)))) order = null;
    if (!N) return { steps: [], ok: true, ops };
    const cache = new Map();
    const stateOf = done => { let s = {}; for (const op of ops) if (done.has(op.id)) s = applyOp(s, op); return s; };
    const keyOf = done => ops.filter(o => done.has(o.id)).map(o => o.id).join(',');
    function options(done, op) {
      const k = keyOf(done) + '|' + op.id;
      if (cache.has(k)) return cache.get(k);
      const st = stateOf(done), out = [];
      for (const c of punchCands(D, op)) {
        // operator stays at the front: part body on the operator side, flange to the backgauge
        out.push(evalOp(D, op, st, c.punch, 'back', c.st));
        if (out.some(o => o.ok && o.punch === c.punch && o.station == c.st)) break; // preferred tool works -> stop
      }
      cache.set(k, out); return out;
    }
    const BEAM = N > 10 ? 5 : 8;
    let beam = [{ done: new Set(), steps: [], cost: 0, prev: null }];
    let evals = 0, lastYield = Date.now();
    for (let stepI = 0; stepI < N; stepI++) {
      const next = [];
      for (const node of beam) {
        const cands = order ? [ops.find(o => o.id === order[stepI])] : ops.filter(o => !node.done.has(o.id) && (!o.dep || node.done.has(o.dep)));
        for (const op of cands) {
          const opts = options(node.done, op); evals++;
          // order penalty: an unbent outer bend in same chain
          const outerLeft = ops.some(o => !node.done.has(o.id) && o.bend.edge === op.bend.edge && o.bend.idx > op.bend.idx);
          for (const o of opts) {
            let c = node.cost + o.cost + (o.ok ? 0 : 400 + o.issues.length * 50);
            if (outerLeft) c += 6;
            const pv = node.prev;
            if (pv) {
              if (o.station != null) { if (pv.station !== o.station) c += 2; } // walk to another station
              else { if (pv.punch !== o.punch.id) c += 25; if (pv.die !== o.die.id) c += 15; }
              const h = handling(pv.h, o.T0);
              c += (h.flip ? 3 : 0) + (h.turn ? 1.5 : 0);
            }
            if (op.kind === 'close' && pv && pv.op !== op.dep) c += 1;
            next.push({ node, op, o, c });
          }
        }
        // report progress and let messages (cancel) through about every 50 ms; browsers make each pause cost at least 4 ms
        if (onProgress && Date.now() - lastYield > 50) { onProgress(stepI / N); await new Promise(r => setTimeout(r, 0)); lastYield = Date.now(); }
      }
      next.sort((a, b) => a.c - b.c);
      const seen = new Set(), nb = [];
      for (const n of next) {
        const d = new Set(n.node.done); d.add(n.op.id);
        const k = keyOf(d) + '@' + n.o.punch.id + '#' + n.o.station;
        if (seen.has(k)) continue; seen.add(k);
        nb.push({ done: d, steps: n.node.steps.concat([n.o]), cost: n.c, prev: { punch: n.o.punch.id, die: n.o.die.id, station: n.o.station, h: { Zb: G.tDir(n.o.T0, [0, 0, 1]), Xb: G.tDir(n.o.T0, [1, 0, 0]) }, op: n.op.id } });
        if (nb.length >= BEAM) break;
      }
      beam = nb;
    }
    return finish(ops, beam[0].steps);
  }

  // annotate raw step results with handling and before/after angles
  function finish(ops, raw) {
    let prevH = null, state = {};
    const steps = raw.map((o, i) => {
      const h = handling(prevH, o.T0); prevH = h;
      const s = { ...o, idx: i, handling: h, before: Object.assign({}, state) };
      state = applyOp(state, o.op);
      s.after = Object.assign({}, state);
      return s;
    });
    return { steps, ok: steps.every(s => s.ok), ops, final: state };
  }

  // compact form of a plan (to pass between worker and page) and its replay
  const compact = P => P.steps.map(s => ({ op: s.op.id, punch: s.punch.id, place: s.place, st: s.station == null ? null : s.station }));
  function replay(D, list) {
    const ops = makeOps(D), raw = [];
    let state = {};
    for (const c of list) {
      const op = ops.find(o => o.id === c.op);
      if (!op) throw new Error('replay: unknown op ' + c.op);
      const punch = Tools.lib.punches.find(p => p.id === c.punch) || op.bend.tool.punch;
      raw.push(evalOp(D, op, state, punch, c.place, c.st));
      state = applyOp(state, op);
    }
    return finish(ops, raw);
  }

  // ------ which tools can do this step (for the step card picker) ------
  const tipFits = (p, die) => !Tools.isBendPunch(p) || p.tipR <= Math.max(0.25 * die.V, 0.25);
  // a tool angle must be smaller than the inside angle of a normal bend (others: no limit here)
  const angFits = (toolAng, b) => (b.type && b.type !== 'std') || !(+toolAng > 180 - b.theta - 2);
  function reasonOf(r, skipShort) {
    const c = r.issues.map(i => i.code).filter(x => !(skipShort && x === 'flangeShort'));
    if (c.some(x => /^hit/.test(x))) return 'hit';
    for (const k of ['gaugeFar', 'punchNoFit', 'overForce', 'overLoad', 'flangeShort']) if (c.includes(k)) return k;
    return r.ok || skipShort ? null : 'bad';
  }
  function toolOptions(D, st) {
    const op = st.op, b = op.bend, t = D.t;
    const fixed = op.kind === 'close' || op.kind === 'jog' || b.type === 'radius';
    const cur = (D.part.stepTool || {})[b.id] || {};
    // recommended = what auto would choose for this bend
    let rec = { punch: st.punch.id, die: st.die.id };
    if (cur.punch || cur.die) {
      const p2 = JSON.parse(JSON.stringify(D.part)); delete p2.stepTool[b.id];
      const D2 = Model.derive(p2), b2 = D2.bends.find(x => x.id === b.id);
      if (b2) rec = { punch: b2.tool.punch.id, die: b2.tool.die.id };
    }
    const out = { fixed, rec, punches: [], dies: [] };
    if (Model.stationsOf(D.part)) { out.fixed = true; out.stations = true; return out; }
    if (fixed) return out;
    const AV = Model.availTools(D.part);
    for (const p of Tools.punches().filter(Tools.isBendPunch)) {
      let why = null;
      if (!AV.P.includes(p)) why = 'notAvail';
      else if (!tipFits(p, st.die)) why = 'tip';
      else if (!angFits(p.tipAngle, b)) why = 'angle';
      else if (p !== st.punch) why = reasonOf(evalOp(D, op, st.before, p, 'back'), true);
      out.punches.push({ tool: p, ok: !why, why });
    }
    for (const d of Tools.dies().filter(d => d.kind === 'v')) {
      let why = null;
      if (!AV.Dz.includes(d)) why = 'notAvail';
      else if (d.V < 2.5 * t) why = 'small';
      else if (!angFits(d.angle, b)) why = 'angle';
      else if (d !== st.die) {
        const p2 = JSON.parse(JSON.stringify(D.part));
        p2.stepTool = Object.assign({}, p2.stepTool, { [b.id]: Object.assign({}, cur, { die: d.id }) });
        const D2 = Model.derive(p2);
        const op2 = D2.errors.length ? null : makeOps(D2).find(o => o.id === op.id);
        if (!op2) why = 'bad';
        else {
          const b2 = op2.bend;
          const pu = tipFits(st.punch, d) ? st.punch : b2.tool.punch;
          if (b2.tool.warn === 'shortFlange') why = 'flangeShort';
          else why = reasonOf(evalOp(D2, op2, st.before, pu, 'back'));
        }
      }
      out.dies.push({ tool: d, ok: !why, why });
    }
    return out;
  }

  // pose for animation: step s at progress p (0..1). returns {ang, T, punchZ, gauge}
  function animPose(D, s, p) {
    const op = s.op, b = op.bend;
    const g0 = op.kind === 'close' ? op.from : 0, g1 = op.target;
    let g, lift;
    if (p < 0.18) { g = g0; lift = 40 * (1 - p / 0.18); }
    else if (p < 0.82) { const q = (p - 0.18) / 0.64; g = g0 + (g1 - g0) * (0.5 - 0.5 * Math.cos(Math.PI * q)); lift = 0; }
    else { g = g1; lift = 40 * ((p - 0.82) / 0.18); }
    const ang = angWith(s.before, op, g);
    const ps = pose(D, op, ang, s.place);
    let pz;
    if (op.kind === 'close') {
      const X = xform(ps.geo, ps.T); pz = topOfMoving(X, b);
    } else pz = ps.zTip;
    return { ang, T: ps.T, geo: ps.geo, punchZ: pz + lift, g, phase: p < 0.18 ? 0 : p < 0.82 ? 1 : 2 };
  }

  return { plan, animPose, xform, makeOps, zTip, toolOptions, compact, replay };
})();
