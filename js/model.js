/* Part model: hand-input definition -> bends, flat lengths, 3D geometry at any bend state */
'use strict';
const Model = (() => {
  const EDGES = ['F', 'R', 'B', 'L'];
  const FRAME = { // outward u, along a = u x n
    F: { u: [0, -1, 0], a: [-1, 0, 0], s: 'R', e: 'L' },
    R: { u: [1, 0, 0], a: [0, -1, 0], s: 'B', e: 'F' },
    B: { u: [0, 1, 0], a: [1, 0, 0], s: 'L', e: 'R' },
    L: { u: [-1, 0, 0], a: [0, 1, 0], s: 'F', e: 'B' },
  };
  const N = [0, 0, 1];
  const ARC_SUB = 8;

  function newFlange(len = 25) { return { len, angle: 90, dir: 'up', type: 'std', radius: 20, gap: 0 }; }
  function newPart() {
    return {
      name: '', material: 'galv', t: 0.9, film: 'top', dimMode: 'out',
      x: 300, y: 1000,
      edges: { F: { fl: [], ext0: 0, ext1: 0 }, R: { fl: [newFlange(25)], ext0: 0, ext1: 0 }, B: { fl: [], ext0: 0, ext1: 0 }, L: { fl: [newFlange(25)], ext0: 0, ext1: 0 } },
      relief: { type: 'round', size: 0 },
    };
  }

  // priority: this bend's own pick (step card) > library preference
  function toolPref(part, bid) {
    const L = Tools.lib.prefs, b = (part && part.stepTool && bid && part.stepTool[bid]) || {};
    const pick = (k, lk) => b[k] && b[k] !== 'auto' ? b[k] : L[lk];
    return { punchPref: pick('punch', 'punchPref'), diePref: pick('die', 'diePref') };
  }
  // tools the operator ticked as available (gooseneck/acute punches, V-dies). Hem and radius tools are always available.
  const isChoice = x => Tools.isBendPunch(x) || x.kind === 'v';
  // staged tooling: several punch+die stations set up along the bed at once
  const stationsOf = part => (part && part.useStations && Array.isArray(part.stations) && part.stations.length) ? part.stations : null;
  function stationLayout(part, bedLen) {
    const ST = stationsOf(part) || [], gap = 40;
    const total = ST.reduce((s, x) => s + (+x.len || 0), 0) + gap * Math.max(0, ST.length - 1);
    let x = (bedLen - total) / 2;
    const out = ST.map((s, i) => { const o = { i, punch: s.punch, die: s.die, len: +s.len || 0, x0: x, x1: x + (+s.len || 0) }; x = o.x1 + gap; return o; });
    return { stations: out, total, over: total > bedLen };
  }
  function availTools(part) {
    const a = (part && part.avail) || {}, ST = stationsOf(part);
    const okP = p => ST ? ST.some(s => s.punch === p.id) : (!isChoice(p) || !a.punches || a.punches.includes(p.id));
    const okD = d => ST ? ST.some(s => s.die === d.id) : (!isChoice(d) || !a.dies || a.dies.includes(d.id));
    return { P: Tools.punches().filter(okP), Dz: Tools.dies().filter(okD) };
  }

  // air-bend inner radius for a die / punch (same rule as chooseTooling)
  const airRadius = (material, die, punch) => Math.max(Tools.mat(material).air * die.V, (punch && punch.tipR) || 0);
  // K-factor from a test strip: flat length `blank` bent to included angle `incl`, outside legs a and b, inner radius r
  function solveCal({ t, blank, a, b, incl = 90, r }) {
    const thDeg = 180 - incl, th = G.rad(thDeg);
    const ded = thDeg <= 90.0001 ? Math.tan(th / 2) * (r + t) : (r + t);
    const Lb = blank - (a - ded) - (b - ded);
    return { K: (Lb / th - r) / t, Lb, bd: a + b - blank, ded };
  }
  // springback (degrees) for a bend: learned from measured angles, else the material estimate
  function springback(part, b, dieId, punchId) {
    const c = Tools.calFor(part.material, +part.t, dieId, punchId);
    if (c && c.sbr != null) return { sb: c.sbr * b.theta, learned: true, n: c.nSb };
    return { sb: Tools.mat(part.material).sb * (1 + 0.04 * b.r / part.t) * Math.min(b.theta, 180) / 90, learned: false, n: 0 };
  }

  const kFactor = (r, t) => {
    const o = Tools.lib.prefs.kOverride; if (o > 0 && o < 1) return o;
    return 0.5 - 0.18 * Math.exp(-0.6 * r / t);
  };

  // ------- tool choice per bend -------
  function chooseTooling(part, fl, flatHint, bid) {
    const t = part.t, mat = Tools.mat(part.material), pref = toolPref(part, bid);
    // inside angle of a normal bend (90 = right angle, 45 = acute). The die and punch angle must be smaller
    // than this or the sheet hits the tools; other flange types are not limited here.
    const A = (!fl.type || fl.type === 'std') && fl.angle !== '' && fl.angle != null && +fl.angle > 0 ? +fl.angle : 90;
    const angPen = (toolAng, acuteKind) => (toolAng > A - 2 ? 6 : 0) + (acuteKind && A >= 80 ? 1 : 0);
    const tipOk = (p, d) => !Tools.isBendPunch(p) || p.tipR <= Math.max(0.25 * d.V, 0.25);
    // force per metre in this die over the die's, the punch's or the machine's rating
    const overLoaded = (d, p) => {
      const q = 68 * t * t / d.V * (mat.uts / 450), mt = +Tools.lib.machine.maxTpm;
      return q > Tools.loadOf(d, false) || (p && q > Tools.loadOf(p, true)) || (mt > 0 && q > mt);
    };
    const { P, Dz } = availTools(part);
    if (fl.type === 'radius') {
      const rp = P.filter(p => p.kind === 'radius');
      let best = null; for (const p of rp) if (!best || Math.abs(p.tipR - fl.radius) < Math.abs(best.tipR - fl.radius)) best = p;
      if (best) {
        const die = Dz.find(d => d.forPunch === best.id) || Dz.filter(d => d.kind === 'v').sort((a, b) => b.V - a.V)[0];
        return { punch: best, die, r: best.tipR, warn: Math.abs(best.tipR - fl.radius) > 0.5 ? 'radiusSub' : null };
      }
    }
    // stations: choose the best punch + die PAIR that is set up on the bed
    const ST = stationsOf(part);
    if (ST) {
      let pairs = ST.map((s, i) => ({ p: Tools.byId(s.punch), d: Tools.byId(s.die), i }))
        .filter(x => x.p && x.d && x.d.kind === 'v' && Tools.isBendPunch(x.p));
      if (pref.diePref !== 'auto' && pairs.some(x => x.d.id === pref.diePref)) pairs = pairs.filter(x => x.d.id === pref.diePref);
      if (pref.punchPref !== 'auto' && pairs.some(x => x.p.id === pref.punchPref)) pairs = pairs.filter(x => x.p.id === pref.punchPref);
      let pick = null, bs = Infinity;
      for (const x of pairs) {
        let s = Math.abs(Math.log(x.d.V / (8 * t)));
        if (x.d.V < 4 * t) s += 0.5; if (x.d.V < 2.5 * t) s += 6;
        if (flatHint && flatHint < 0.72 * x.d.V) s += 4;
        if (overLoaded(x.d, x.p)) s += 8;
        s += Math.abs(Math.log(Math.max(x.p.tipR, 0.3) / t)) * 0.5;
        if (!tipOk(x.p, x.d)) s += 5;
        s += angPen(+x.d.angle, +x.d.angle < 60) + angPen(+x.p.tipAngle, x.p.kind === 'acute');
        if (s < bs) { bs = s; pick = x; }
      }
      if (pick) {
        const die = pick.d, punch = pick.p;
        return { punch, die, r: Math.max(mat.air * die.V, punch.tipR || 0), warn: flatHint && flatHint < 0.72 * die.V ? 'shortFlange' : null, station: pick.i };
      }
    }
    let vd = Dz.filter(d => d.kind === 'v');
    let forcedDie = false;
    if (pref.diePref !== 'auto') { const f = vd.find(d => d.id === pref.diePref); if (f) { vd = [f]; forcedDie = true; } }
    let die = null, best = Infinity, warn = null;
    for (const d of vd) {
      let s = Math.abs(Math.log(d.V / (8 * t)));
      if (d.V < 4 * t) s += 0.5; if (d.V < 2.5 * t) s += 6;
      if (flatHint && flatHint < 0.72 * d.V) s += 4;
      if (overLoaded(d, null)) s += 8;
      s += angPen(+d.angle, +d.angle < 60);
      if (s < best) { best = s; die = d; }
    }
    if (!die) return { punch: P[0], die: Dz[0], r: t, warn: 'noTool' };
    if (flatHint && flatHint < 0.72 * die.V) warn = 'shortFlange';
    else if (forcedDie && die.V < 4 * t) warn = 'dieOdd';
    let gp = P.filter(Tools.isBendPunch);
    if (pref.punchPref !== 'auto') { const f = P.find(p => p.id === pref.punchPref); if (f && tipOk(f, die)) gp = [f]; }
    let punch = null; best = Infinity;
    for (const p of gp) {
      let s = Math.abs(Math.log(Math.max(p.tipR, 0.3) / t));
      if (!tipOk(p, die)) s += 5;
      s += angPen(+p.tipAngle, p.kind === 'acute');
      if (p.kind === 'straight') s += 0.2; // gooseneck first: more room for return flanges; the planner tries the others on a hit
      if (s < best) { best = s; punch = p; }
    }
    punch = punch || P[0];
    const r = Math.max(mat.air * die.V, punch.tipR || 0);
    return { punch, die, r, warn };
  }

  // ------- derive bends & flat lengths -------
  // corner of the flat base between two edges, e.g. 'FR'
  const cornerKey = (E, nb) => ('FB'.includes(E) ? E + nb : nb + E);
  const CORNERS = ['FL', 'FR', 'BR', 'BL'];
  // angled edges: a chamfered base corner can carry its own flange chain (part.edges[corner])
  const isChamfer = c => !!(c && c.type === 'chamfer' && +c.size > 0);
  const angledKeys = part => CORNERS.filter(k => isChamfer((part.corners || {})[k]));
  const chainKeys = part => EDGES.concat(angledKeys(part).filter(k => part.edges[k] && (part.edges[k].fl || []).length));
  const isAngled = E => E.length === 2;
  // hem style of an old part: gap > 0 meant an open hem
  const hemStyle = fl => fl.hem || ((+fl.gap || 0) > 0 ? 'open' : 'closed');
  // teardrop: extra angle past 180 so the leg (straight s) touches the sheet. rho = mid radius
  function tearBeta(rho, s, t) {
    const f = bb => rho * (1 + Math.cos(bb)) - s * Math.sin(bb) - t;
    if (f(G.rad(80)) > 0) return 80;
    let lo = 0, hi = G.rad(80);
    for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; }
    return G.deg((lo + hi) / 2);
  }

  function derive(part) {
    const t = +part.t, errors = [], warns = [], out = part.dimMode !== 'in';
    if (!(t > 0)) errors.push({ edge: 'base', code: 'thick' });
    const dedOf = (theta, r) => {
      const th = G.rad(theta);
      if (theta <= 90.0001) return Math.tan(th / 2) * (r + (out ? t : 0));
      return r + (out ? t : 0);
    };
    const setGeom = (b, r, K) => { b.r = r; b.K = K; b.Lb = G.rad(b.theta) * (r + K * t); b.ded = dedOf(b.theta, r); };
    const offTool = () => {
      const p = Tools.punches().find(x => x.kind === 'offset'), d = p && Tools.dies().find(x => x.kind === 'offset');
      return p && d ? { punch: p, die: d } : null;
    };
    const chains = {}, bends = [], keys = chainKeys(part);
    for (const E of keys) {
      const ed = part.edges[E], fls = ed.fl || [];
      const ch = { E, ...(FRAME[E] || { angled: true }), bends: [], straights: [], len: 0, O: null };
      fls.forEach((fl, i) => {
        const L = +fl.len, sign = fl.dir === 'down' ? -1 : 1;
        if (fl.type === 'joggle') {
          // joggle = two opposite bends. H = how far the flange is shifted (sheet to sheet)
          const H = Math.max(0.1, +fl.jh || 0), al = G.clamp(+fl.jang || 45, 10, 90), A = G.rad(al);
          const tool = chooseTooling(part, { type: 'std', len: H / Math.sin(A) + 2 * t }, H / Math.sin(A) + 2 * t, E + i);
          const mk = (sub, sg, len) => {
            const b = { id: E + i + sub, edge: E, idx: ch.bends.length, fi: i, sub, type: 'joggle', fl, theta: al, sign: sg, len, tool, cal: false, jog: { H, al } };
            setGeom(b, tool.r, kFactor(Math.max(tool.r, 0.01), t));
            ch.bends.push(b); bends.push(b); return b;
          };
          const b1 = mk('', sign, 0), b2 = mk('j', -sign, L);
          // mid-line shift = 2 rho (1 - cos a) + wall * sin a; rho = r + t/2
          let wall = (H - 2 * (b1.r + t / 2) * (1 - Math.cos(A))) / Math.sin(A);
          if (wall < 0) { // radii would overlap: tighter radius, no straight wall
            const r = Math.max(0.05, H / (2 * (1 - Math.cos(A))) - t / 2);
            for (const x of [b1, b2]) setGeom(x, r, kFactor(r, t));
            wall = 0; b1.jog.tight = true;
          }
          b1.len = wall + b1.ded + b2.ded;
          // a short wall can't be bent in two hits (the die would hold both bends) -> one hit with an offset tool
          const one = wall + b1.Lb / 2 + b2.Lb / 2 < 0.72 * tool.die.V;
          b1.jog.one = b2.jog.one = one; b1.jog.pair = b2.id; b2.jog.pair = b1.id; b1.jog.wall = wall;
          if (one) {
            const ot = offTool();
            if (ot) { const tl = { punch: ot.punch, die: ot.die, r: b1.r, warn: null }; b1.tool = b2.tool = tl; }
            else warns.push({ bend: b1.id, code: 'noOffsetTool' });
          }
          if (tool.warn && !one) warns.push({ bend: b1.id, code: tool.warn });
          return;
        }
        const tool = chooseTooling(part, fl, L, E + i);
        let theta, r = tool.r, type = fl.type;
        const b = { id: E + i, edge: E, idx: ch.bends.length, fi: i, sub: '', type, fl, sign, len: L, tool, cal: false };
        if (type === 'hem') {
          const hs = hemStyle(fl); b.hem = hs;
          if (hs === 'tear') { r = Math.max(0.05, (+fl.bulb || 2 * t) / 2); theta = 180; }
          else if (hs === 'roll') { r = Math.max(t, +fl.roll || 5); theta = G.clamp(+fl.rollAng || 270, 180, 330); }
          else { r = Math.max(0.01, (hs === 'open' ? +fl.gap || 0 : 0) / 2); theta = 180; }
        } else {
          const A = fl.angle === '' || fl.angle == null ? 90 : +fl.angle;
          if (!(A >= 1 && A <= 179)) errors.push({ edge: E, idx: i, code: 'angleRange' });
          theta = G.clamp(180 - (Number.isFinite(A) ? A : 90), 1, 179);
        }
        b.theta = theta;
        let K = kFactor(Math.max(r, 0.01), t);
        // measured test bends for this material / thickness / die / punch replace the formula
        const calc = type === 'std' ? Tools.calFor(part.material, t, tool.die.id, tool.punch.id) : null;
        if (calc && calc.K != null) { r = calc.r; K = calc.K; b.cal = true; }
        setGeom(b, r, K);
        if (b.hem === 'tear') { // leg comes back to touch the sheet
          b.theta = 180 + tearBeta(r + t / 2, Math.max(0.1, L - b.ded), t);
          setGeom(b, r, K);
        }
        if (tool.warn) warns.push({ bend: b.id, code: tool.warn });
        ch.bends.push(b); bends.push(b);
      });
      ch.bends.forEach((b, i) => {
        const next = ch.bends[i + 1];
        const s = b.len - b.ded - (next ? next.ded : 0);
        const tight = b.jog && b.jog.tight && b.sub === '';
        if (!(b.len > 0)) errors.push({ edge: E, idx: b.fi, code: 'lenMissing' });
        else if (s < -0.01 && !tight) errors.push({ edge: E, idx: b.fi, code: 'tooShort', v: G.r1(s) });
        ch.straights.push(Math.max(0.01, s));
      });
      chains[E] = ch;
    }
    const d = E => chains[E].bends.length ? chains[E].bends[0].ded : 0;
    const X = +part.x, Y = +part.y;
    const base = { xL: -X / 2 + d('L'), xR: X / 2 - d('R'), yF: -Y / 2 + d('F'), yB: Y / 2 - d('B') };
    if (!(X > 0) || !(Y > 0)) errors.push({ edge: 'base', code: 'baseMissing' });
    if (base.xR - base.xL < 0.5 || base.yB - base.yF < 0.5) errors.push({ edge: 'base', code: 'baseSmall' });
    const corner = {
      F: [base.xR, base.yF], R: [base.xR, base.yB], B: [base.xL, base.yB], L: [base.xL, base.yF],
    };
    // corner cuts (chamfer / round) on the flat base
    const cuts = {};
    for (const k of CORNERS) {
      const c = (part.corners || {})[k];
      const size = c && c.type && c.type !== 'none' ? +c.size || 0 : 0;
      if (size > 0) {
        const round = c.type === 'round', s2 = !round && +c.size2 > 0 ? +c.size2 : size;
        cuts[k] = { type: round ? 'round' : 'chamfer', size, sx: size, sy: s2 }; // sx along X (front/back edge), sy along Y
      }
    }
    const cutAlong = (cu, ux) => Math.abs(ux) > 0.5 ? cu.sx : cu.sy;
    const bw = base.xR - base.xL, bh = base.yB - base.yF;
    for (const k in cuts) if (cuts[k].sx > bw / 2 - 0.1 || cuts[k].sy > bh / 2 - 0.1) errors.push({ edge: 'base', code: 'cutBig', v: k });
    const basePts = { FL: [base.xL, base.yF], FR: [base.xR, base.yF], BR: [base.xR, base.yB], BL: [base.xL, base.yB] };
    for (const E of EDGES) {
      const ch = chains[E], ed = part.edges[E];
      const e0 = +ed.ext0 || 0, e1 = +ed.ext1 || 0;
      const [cx, cy] = corner[E];
      const side = (E === 'F' || E === 'B') ? bw : bh;
      ch.O = G.madd([cx, cy, 0], ch.a, -e0);
      ch.len = side + e0 + e1;
      if (ch.bends.length && ch.len < 1) errors.push({ edge: E, code: 'widthSmall' });
      ch.dev = ch.bends.reduce((s, b, i) => s + b.Lb + ch.straights[i], 0);
      // tabs (partial flanges): material only on these spans along the edge
      let spans = [];
      const tabs = (ed.tabs || []).filter(x => x && +x.w > 0);
      if (tabs.length && ch.bends.length) {
        for (const tb of tabs) {
          const s0 = +tb.s || 0, s1 = s0 + (+tb.w);
          if (s0 < -0.01 || s1 > ch.len + 0.01) errors.push({ edge: E, code: 'tabOut', v: G.r1(ch.len) });
          spans.push([G.clamp(s0, 0, ch.len), G.clamp(s1, 0, ch.len)]);
        }
        spans.sort((p, q) => p[0] - q[0]);
        const m = [];
        for (const sp of spans) { if (m.length && sp[0] <= m[m.length - 1][1] + 1e-6) m[m.length - 1][1] = Math.max(m[m.length - 1][1], sp[1]); else m.push(sp.slice()); }
        spans = m.filter(sp => sp[1] - sp[0] > 0.05);
      } else spans = [[0, ch.len]];
      // a cut base corner trims the flanges next to it
      const cs = cuts[cornerKey(E, ch.s)], ce = cuts[cornerKey(E, ch.e)];
      const lo = cs ? e0 + cutAlong(cs, ch.a[0]) : -Infinity, hi = ce ? e0 + side - cutAlong(ce, ch.a[0]) : Infinity;
      spans = spans.map(sp => [Math.max(sp[0], lo), Math.min(sp[1], hi)]).filter(sp => sp[1] - sp[0] > 0.05);
      if (!spans.length) { if (ch.bends.length) errors.push({ edge: E, code: 'widthSmall' }); spans = [[0, Math.max(ch.len, 1)]]; }
      ch.spans = spans; ch.w0 = spans[0][0]; ch.w1 = spans[spans.length - 1][1];
      ch.mlen = spans.reduce((s, sp) => s + sp[1] - sp[0], 0);
      ch.blen = ch.w1 - ch.w0; // length the punch has to cover
    }
    // angled edges: the chamfer line of the base, from the next-side point (O) back to the previous-side point
    const ORDER = ['FL', 'FR', 'BR', 'BL'];
    const chamferEnds = k => {
      const n = ORDER.indexOf(k), V = basePts[k], cu = cuts[k];
      const Pv = basePts[ORDER[(n + 3) % 4]], Nx = basePts[ORDER[(n + 1) % 4]];
      const uIn = [Math.sign(Pv[0] - V[0]), Math.sign(Pv[1] - V[1])], uOut = [Math.sign(Nx[0] - V[0]), Math.sign(Nx[1] - V[1])];
      const cI = cutAlong(cu, uIn[0]), cO = cutAlong(cu, uOut[0]);
      return { A: [V[0] + uIn[0] * cI, V[1] + uIn[1] * cI], Bq: [V[0] + uOut[0] * cO, V[1] + uOut[1] * cO], uIn, uOut, cI, cO };
    };
    for (const k of keys) {
      if (!isAngled(k)) continue;
      const ch = chains[k];
      if (!cuts[k]) { errors.push({ edge: k, code: 'widthSmall' }); continue; }
      const { A, Bq } = chamferEnds(k), L = Math.hypot(A[0] - Bq[0], A[1] - Bq[1]), d = [(Bq[0] - A[0]) / L, (Bq[1] - A[1]) / L];
      ch.u = [d[1], -d[0], 0]; ch.a = [-d[0], -d[1], 0]; ch.O = [Bq[0], Bq[1], 0]; ch.len = L;
      ch.angle = G.deg(Math.atan2(ch.u[1], ch.u[0]));
      ch.dev = ch.bends.reduce((s, b, i) => s + b.Lb + ch.straights[i], 0);
      ch.spans = [[0, L]]; ch.w0 = 0; ch.w1 = L; ch.mlen = L; ch.blen = L;
      if (L < 1) errors.push({ edge: k, code: 'widthSmall' });
    }
    // flat pattern rectangles in XY (flat state, base at center)
    const rects = [[base.xL, base.yF, base.xR, base.yB]];
    const bendLines = [];
    for (const E of keys) {
      const ch = chains[E]; if (!ch.bends.length || !ch.spans) continue;
      for (const [w0, w1] of ch.spans) {
        const p0 = G.madd(ch.O, ch.a, w0), p1 = G.madd(ch.O, ch.a, w1), q0 = G.madd(p0, ch.u, ch.dev);
        if (!isAngled(E)) rects.push([Math.min(p0[0], p1[0], q0[0]), Math.min(p0[1], p1[1], q0[1]), Math.max(p0[0], p1[0], q0[0]), Math.max(p0[1], p1[1], q0[1])]);
        let s = 0;
        ch.bends.forEach((b, i) => {
          const c = s + b.Lb / 2;
          bendLines.push({ id: b.id, a: G.madd(p0, ch.u, c), b: G.madd(p1, ch.u, c), sign: b.sign, theta: b.theta, type: b.type });
          s += b.Lb + ch.straights[i];
        });
      }
    }
    const flat = flatOutline(rects);
    // corner cuts: shorten the two outline edges at the base corner and join them
    for (const k in cuts) {
      const V = basePts[k], ends = [];
      for (const sg of flat.segs) for (let e = 0; e < 2; e++) {
        if (Math.hypot(sg[e][0] - V[0], sg[e][1] - V[1]) > 1e-4) continue;
        const Q = sg[1 - e], L = Math.hypot(Q[0] - V[0], Q[1] - V[1]);
        const u = [(Q[0] - V[0]) / L, (Q[1] - V[1]) / L], c = cutAlong(cuts[k], u[0]);
        if (L < c - 1e-6) continue;
        sg[e] = [V[0] + u[0] * c, V[1] + u[1] * c]; ends.push({ p: sg[e], u });
      }
      if (ends.length !== 2) { warns.push({ code: 'cutSkip', v: k }); continue; }
      if (cuts[k].type === 'round') {
        const c = cuts[k].size;
        const C = [V[0] + (ends[0].u[0] + ends[1].u[0]) * c, V[1] + (ends[0].u[1] + ends[1].u[1]) * c];
        const a0 = Math.atan2(ends[0].p[1] - C[1], ends[0].p[0] - C[0]);
        let a1 = Math.atan2(ends[1].p[1] - C[1], ends[1].p[0] - C[0]), da = a1 - a0;
        while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
        let prev = ends[0].p;
        for (let n = 1; n <= 8; n++) { const an = a0 + da * n / 8, q = [C[0] + c * Math.cos(an), C[1] + c * Math.sin(an)]; flat.segs.push([prev, q]); prev = q; }
        flat.area -= c * c * (1 - Math.PI / 4);
      } else {
        flat.area -= cuts[k].sx * cuts[k].sy / 2;
        const ch = chains[k];
        if (ch && ch.bends.length && ch.u) { // flange on the angled edge: rectangle out from the chamfer line
          const o = p => [p[0] + ch.u[0] * ch.dev, p[1] + ch.u[1] * ch.dev], P1 = ends[0].p, P2 = ends[1].p;
          flat.segs.push([P1, o(P1)], [o(P1), o(P2)], [o(P2), P2]); flat.area += ch.len * ch.dev;
          for (const q of [o(P1), o(P2)]) { flat.box[0] = Math.min(flat.box[0], q[0]); flat.box[1] = Math.min(flat.box[1], q[1]); flat.box[2] = Math.max(flat.box[2], q[0]); flat.box[3] = Math.max(flat.box[3], q[1]); }
          flat.w = flat.box[2] - flat.box[0]; flat.h = flat.box[3] - flat.box[1];
        } else flat.segs.push([ends[0].p, ends[1].p]);
      }
    }
    // corner relief: where two flanges meet at a base corner, cut a round / square notch so the bends don't tear
    const rel = part.relief && part.relief.type && part.relief.type !== 'none' ? part.relief : null, reliefs = [];
    if (rel) for (const k of CORNERS) {
      if (cuts[k]) continue;
      const c1 = chains[k[0]], c2 = chains[k[1]];
      if (!c1.bends.length || !c2.bends.length) continue;
      const atCorner = ch => {
        const ed = part.edges[ch.E];
        return cornerKey(ch.E, ch.s) === k ? !(+ed.ext0) && ch.spans[0][0] < 1e-6 : !(+ed.ext1) && ch.spans[ch.spans.length - 1][1] > ch.len - 1e-6;
      };
      if (!atCorner(c1) || !atCorner(c2)) continue;
      let s = +rel.size > 0 ? +rel.size : t + Math.max(c1.bends[0].r, c2.bends[0].r);
      s = Math.min(s, 0.9 * Math.min(c1.dev, c2.dev), Math.min(bw, bh) / 2 - 0.1);
      if (!(s > 0.05)) continue;
      const V = basePts[k], ends = [];
      for (const sg of flat.segs) for (let e = 0; e < 2; e++) {
        if (Math.hypot(sg[e][0] - V[0], sg[e][1] - V[1]) > 1e-4) continue;
        const Q = sg[1 - e], L = Math.hypot(Q[0] - V[0], Q[1] - V[1]);
        if (L < s - 1e-6) continue;
        const u = [(Q[0] - V[0]) / L, (Q[1] - V[1]) / L];
        ends.push({ sg, e, u });
      }
      if (ends.length !== 2) continue;
      for (const x of ends) x.sg[x.e] = [V[0] + x.u[0] * s, V[1] + x.u[1] * s];
      const [u0, u1] = [ends[0].u, ends[1].u], at = (a, b) => [V[0] + (a[0] + b[0]) * s, V[1] + (a[1] + b[1]) * s];
      const path = [ends[0].sg[ends[0].e]];
      let patch;
      if (rel.type === 'square') {
        const m0 = [-u0[0], -u0[1]], m1 = [-u1[0], -u1[1]];
        path.push(at(u0, m1), at(m0, m1), at(m0, u1));
        flat.area -= 3 * s * s;
        patch = [V, [V[0] - u0[0] * s, V[1] - u0[1] * s], at([-u0[0], -u0[1]], [-u1[0], -u1[1]]), [V[0] - u1[0] * s, V[1] - u1[1] * s]];
      } else {
        const a0 = Math.atan2(u0[1], u0[0]); let da = Math.atan2(u1[1], u1[0]) - a0;
        while (da > Math.PI) da -= 2 * Math.PI; while (da <= -Math.PI) da += 2 * Math.PI;
        const long = da > 0 ? da - 2 * Math.PI : da + 2 * Math.PI; // the long way round goes through the base
        for (let q = 1; q < 18; q++) path.push([V[0] + s * Math.cos(a0 + long * q / 18), V[1] + s * Math.sin(a0 + long * q / 18)]);
        flat.area -= 0.75 * Math.PI * s * s;
        const b0 = Math.atan2(-u0[1], -u0[0]); let db = Math.atan2(-u1[1], -u1[0]) - b0;
        while (db > Math.PI) db -= 2 * Math.PI; while (db <= -Math.PI) db += 2 * Math.PI;
        patch = [V]; for (let q = 0; q <= 6; q++) patch.push([V[0] + s * Math.cos(b0 + db * q / 6), V[1] + s * Math.sin(b0 + db * q / 6)]);
      }
      path.push(ends[1].sg[ends[1].e]);
      for (let q = 1; q < path.length; q++) flat.segs.push([path[q - 1], path[q]]);
      reliefs.push({ k, type: rel.type === 'square' ? 'square' : 'round', s, V, patch });
    }
    // base outline (CCW) with the cuts, for the 3D base
    let basePoly = null;
    if (Object.keys(cuts).length) {
      basePoly = [];
      const order = ['FL', 'FR', 'BR', 'BL'];
      order.forEach((k, n) => {
        const V = basePts[k], cu = cuts[k];
        if (!cu) { basePoly.push(V); return; }
        const P = basePts[order[(n + 3) % 4]], Nx = basePts[order[(n + 1) % 4]], c = cu.size;
        const uIn = [Math.sign(P[0] - V[0]), Math.sign(P[1] - V[1])], uOut = [Math.sign(Nx[0] - V[0]), Math.sign(Nx[1] - V[1])];
        const A = [V[0] + uIn[0] * cutAlong(cu, uIn[0]), V[1] + uIn[1] * cutAlong(cu, uIn[0])], Bq = [V[0] + uOut[0] * cutAlong(cu, uOut[0]), V[1] + uOut[1] * cutAlong(cu, uOut[0])];
        if (cu.type === 'round') {
          const C = [V[0] + (uIn[0] + uOut[0]) * c, V[1] + (uIn[1] + uOut[1]) * c];
          const a0 = Math.atan2(A[1] - C[1], A[0] - C[0]); let da = Math.atan2(Bq[1] - C[1], Bq[0] - C[0]) - a0;
          while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
          for (let q = 0; q <= 8; q++) basePoly.push([C[0] + c * Math.cos(a0 + da * q / 8), C[1] + c * Math.sin(a0 + da * q / 8)]);
        } else { basePoly.push(A); basePoly.push(Bq); }
      });
    }
    // holes and cutouts
    const holes = deriveHoles(part, chains, base, t, X, Y, warns);
    for (const h of holes) flat.area -= h.area;
    const mat = Tools.mat(part.material);
    flat.weight = flat.area * t * mat.rho / 1e6;
    // handling: heavy or big sheets need a second person or sheet followers
    if (flat.weight > 15) warns.push({ code: 'heavy', v: G.r1(flat.weight) });
    if (Math.max(flat.w, flat.h) > 2000 && Math.min(flat.w, flat.h) > 600) warns.push({ code: 'bigSheet' });
    flat.bendLines = bendLines;
    flat.holes = holes;
    flat.segs = flat.segs.filter(sg => Math.hypot(sg[1][0] - sg[0][0], sg[1][1] - sg[0][1]) > 1e-6);
    flat.reliefs = reliefs;
    return { part, t, chains, keys, bends, base, errors, warns, flat, holes, cuts, basePoly, reliefs };
  }

  // a point of the flat blank -> { face, x, y } in hole coordinates (null if on a bend zone or off the part)
  function locateFlat(D, P) {
    const B = D.base, X = +D.part.x, Y = +D.part.y;
    if (P[0] >= B.xL - 1e-6 && P[0] <= B.xR + 1e-6 && P[1] >= B.yF - 1e-6 && P[1] <= B.yB + 1e-6) return { face: 'base', x: P[0] + X / 2, y: P[1] + Y / 2 };
    for (const E of D.keys || EDGES) {
      const ch = D.chains[E]; if (!ch.bends.length || !ch.O) continue;
      const r = [P[0] - ch.O[0], P[1] - ch.O[1]], s = r[0] * ch.u[0] + r[1] * ch.u[1], w = r[0] * ch.a[0] + r[1] * ch.a[1];
      if (s < 0 || !ch.spans.some(sp => w >= sp[0] - 1e-6 && w <= sp[1] + 1e-6)) continue;
      let pos = 0;
      for (let k = 0; k < ch.bends.length; k++) {
        const b = ch.bends[k], st0 = pos + b.Lb, st1 = st0 + ch.straights[k];
        if (s >= pos && s < st0) return null; // on the bend
        if (s >= st0 && s <= st1 + 1e-6) {
          const next = ch.bends[k + 1];
          if (next && next.fi === b.fi) return null; // joggle wall
          return { face: E + ':' + b.fi, x: w, y: s - st0 + b.ded };
        }
        pos = st1;
      }
    }
    return null;
  }

  // ------- holes: base (x from left, y from front, outside) or flange face 'E:i' (x along edge, y from bend) -------
  function deriveHoles(part, chains, base, t, X, Y, warns) {
    const out = [];
    (part.holes || []).forEach((h, n) => {
      const round = h.shape !== 'rect';
      const hw = round ? (+h.d || 0) / 2 : (+h.w || 0) / 2, hh = round ? hw : (+h.h || 0) / 2;
      if (!(hw > 0 && hh > 0)) return;
      const x = +h.x || 0, y = +h.y || 0;
      const o = { n, src: h, round, hw, hh, area: round ? Math.PI * hw * hw : 4 * hw * hh };
      const near = (dist, b, side) => {
        const min = 2 * t + b.r;
        if (dist < min - 0.01 && !warns.some(w => w.code === 'holeOut' && w.hole === n + 1)) warns.push({ code: 'holeNear', hole: n + 1, v: G.r1(Math.max(0, dist)), min: G.r1(min), e: b.edge, i: b.fi + 1, side });
      };
      if (!h.face || h.face === 'base') {
        o.face = 'base'; o.c = [-X / 2 + x, -Y / 2 + y]; o.ax = [1, 0]; o.ay = [0, 1];
        if (x - hw < -0.01 || x + hw > X + 0.01 || y - hh < -0.01 || y + hh > Y + 0.01) warns.push({ code: 'holeOut', hole: n + 1 });
        // distance from the hole edge to the outside of each bent flange
        const dists = { L: x - hw, R: X - x - hw, F: y - hh, B: Y - y - hh };
        for (const E of EDGES) { const b = chains[E].bends[0]; if (b) near(dists[E], b, 'base'); }
      } else {
        const [E, si] = String(h.face).split(':'), ch = chains[E], fi = +si;
        if (!ch) return;
        const ks = ch.bends.map((b, k) => b.fi === fi ? k : -1).filter(k => k >= 0);
        if (!ks.length) return;
        const k = ks[ks.length - 1], b = ch.bends[k], next = ch.bends[k + 1];
        let s = 0; for (let j = 0; j < k; j++) s += ch.bends[j].Lb + ch.straights[j];
        s += b.Lb + (y - b.ded);
        o.face = E + ':' + fi; o.E = E; o.k = k; o.s = y - b.ded; o.w = x;
        o.c = [ch.O[0] + ch.u[0] * s + ch.a[0] * x, ch.O[1] + ch.u[1] * s + ch.a[1] * x];
        o.ax = [ch.a[0], ch.a[1]]; o.ay = [ch.u[0], ch.u[1]];
        if (y - hh < -0.01 || y + hh > b.len + 0.01 || !ch.spans.some(sp => x - hw >= sp[0] - 0.01 && x + hw <= sp[1] + 0.01)) warns.push({ code: 'holeOut', hole: n + 1 });
        near(y - hh, b, 'prev');
        if (next) near(b.len - y - hh, next, 'next');
      }
      // outline in the flat (closed polygon)
      const pts = [];
      if (round) { const m = 24; for (let q = 0; q < m; q++) { const an = 2 * Math.PI * q / m; pts.push([Math.cos(an) * hw, Math.sin(an) * hw]); } }
      else pts.push([-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]);
      o.local = pts;
      o.poly = pts.map(([u, v]) => [o.c[0] + o.ax[0] * u + o.ay[0] * v, o.c[1] + o.ax[1] * u + o.ay[1] * v]);
      out.push(o);
    });
    return out;
  }

  // union outline of axis-aligned rectangles via grid
  function flatOutline(rects) {
    const xs = [...new Set(rects.flatMap(r => [r[0], r[2]]).map(v => Math.round(v * 1000) / 1000))].sort((a, b) => a - b);
    const ys = [...new Set(rects.flatMap(r => [r[1], r[3]]).map(v => Math.round(v * 1000) / 1000))].sort((a, b) => a - b);
    const nx = xs.length - 1, ny = ys.length - 1;
    const cov = (i, j) => {
      if (i < 0 || j < 0 || i >= nx || j >= ny) return false;
      const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2;
      return rects.some(r => cx > r[0] && cx < r[2] && cy > r[1] && cy < r[3]);
    };
    const segs = []; let area = 0;
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      if (!cov(i, j)) continue;
      area += (xs[i + 1] - xs[i]) * (ys[j + 1] - ys[j]);
      if (!cov(i - 1, j)) segs.push([[xs[i], ys[j]], [xs[i], ys[j + 1]]]);
      if (!cov(i + 1, j)) segs.push([[xs[i + 1], ys[j]], [xs[i + 1], ys[j + 1]]]);
      if (!cov(i, j - 1)) segs.push([[xs[i], ys[j]], [xs[i + 1], ys[j]]]);
      if (!cov(i, j + 1)) segs.push([[xs[i], ys[j + 1]], [xs[i + 1], ys[j + 1]]]);
    }
    // merge collinear
    const merged = [];
    const key = s => s[0][0] === s[1][0] ? 'v' + s[0][0] : 'h' + s[0][1];
    const groups = {};
    segs.forEach(s => { (groups[key(s)] = groups[key(s)] || []).push(s); });
    for (const k in groups) {
      const vert = k[0] === 'v', g = groups[k].map(s => vert ? [Math.min(s[0][1], s[1][1]), Math.max(s[0][1], s[1][1])] : [Math.min(s[0][0], s[1][0]), Math.max(s[0][0], s[1][0])]).sort((a, b) => a[0] - b[0]);
      const c = +k.slice(1); let cur = null;
      for (const iv of g) {
        if (cur && Math.abs(iv[0] - cur[1]) < 1e-6) cur[1] = iv[1];
        else { if (cur) merged.push(cur); cur = iv.slice(); }
      }
      if (cur) merged.push(cur);
      merged.forEach(m => { if (!m.done) { m.done = 1; m.seg = vert ? [[c, m[0]], [c, m[1]]] : [[m[0], c], [m[1], c]]; } });
    }
    const box = [xs[0], ys[0], xs[nx], ys[ny]];
    return { segs: merged.map(m => m.seg), area, w: box[2] - box[0], h: box[3] - box[1], box };
  }

  // ------- 2D profile of a chain at current angles -------
  // ang: object bendId -> current unsigned bend angle (deg)
  function chainProfile(D, ch, ang) {
    const t = D.t, pts = [], info = [];
    let p = [0, 0], phi = 0;
    const nl = f => [-Math.sin(f), Math.cos(f)];
    const push = (reg, kind) => pts.push({ p: p.slice(), nl: nl(phi), reg, kind });
    push(0, 'start');
    ch.bends.forEach((b, i) => {
      const g = G.rad(Math.max(0, ang[b.id] || 0)), sg = b.sign;
      const S = p.slice(), phi0 = phi;
      let C = null, rho = Infinity;
      if (g < 1e-3) {
        const d = [Math.cos(phi), Math.sin(phi)];
        for (let k = 1; k <= 2; k++) { p = [S[0] + d[0] * b.Lb * k / 2, S[1] + d[1] * b.Lb * k / 2]; push(i + 0.5, 'arc'); }
      } else {
        rho = b.Lb / g + (0.5 - b.K) * t;
        const n0 = nl(phi0);
        C = [S[0] + sg * n0[0] * rho, S[1] + sg * n0[1] * rho];
        const nsub = Math.max(2, Math.ceil(ARC_SUB * g / Math.PI * 2));
        for (let k = 1; k <= nsub; k++) {
          phi = phi0 + sg * g * k / nsub;
          const nn = nl(phi);
          p = [C[0] - sg * nn[0] * rho, C[1] - sg * nn[1] * rho];
          push(i + 0.5, 'arc');
        }
      }
      info.push({ S, phi0, C, rho, g, sg, E: p.slice(), phi1: phi });
      const d = [Math.cos(phi), Math.sin(phi)];
      p = [p[0] + d[0] * ch.straights[i], p[1] + d[1] * ch.straights[i]];
      push(i + 1, 'flat');
    });
    return { pts, info };
  }

  const to3 = (ch, s, h, w) => [ch.O[0] + ch.u[0] * s + ch.a[0] * w, ch.O[1] + ch.u[1] * s + ch.a[1] * w, h];

  // ------- 3D pieces (boxes) for collision + mesh -------
  function geometry(D, ang) {
    const t = D.t, h = t / 2, pieces = [];
    const B = D.base;
    if (D.basePoly) pieces.push({ chain: 'base', reg: 0, kind: 'base', poly: D.basePoly, c: D.basePoly.flatMap(p => [[p[0], p[1], h], [p[0], p[1], -h]]) });
    else pieces.push({
      chain: 'base', reg: 0, kind: 'base',
      c: [[B.xL, B.yF, h], [B.xR, B.yF, h], [B.xR, B.yF, -h], [B.xL, B.yF, -h], [B.xL, B.yB, h], [B.xR, B.yB, h], [B.xR, B.yB, -h], [B.xL, B.yB, -h]],
    });
    const prof = {};
    for (const E of D.keys || EDGES) {
      const ch = D.chains[E]; if (!ch.bends.length || !ch.O) continue;
      const pr = chainProfile(D, ch, ang); prof[E] = pr;
      for (let k = 1; k < pr.pts.length; k++) {
        const A = pr.pts[k - 1], Bp = pr.pts[k];
        const tA = [A.p[0] + A.nl[0] * h, A.p[1] + A.nl[1] * h], bA = [A.p[0] - A.nl[0] * h, A.p[1] - A.nl[1] * h];
        const tB = [Bp.p[0] + Bp.nl[0] * h, Bp.p[1] + Bp.nl[1] * h], bB = [Bp.p[0] - Bp.nl[0] * h, Bp.p[1] - Bp.nl[1] * h];
        const q = [tA, tB, bB, bA];
        ch.spans.forEach((sp, si) => {
          const c = [];
          for (const w of sp) for (const v of q) c.push(to3(ch, v[0], v[1], w));
          pieces.push({ chain: E, reg: Bp.reg, kind: Bp.kind, c, span: si, last: k === pr.pts.length - 1, first: k === 1 });
        });
      }
    }
    // holes: outline on both faces (drawn dark), follows the bent flange
    const holes = (D.holes || []).map(o => {
      const off = h + Math.max(0.04, t * 0.05);
      if (o.face === 'base') {
        const P = o.poly;
        return { o, top: P.map(p => [p[0], p[1], off]), bot: P.map(p => [p[0], p[1], -off]) };
      }
      const ch = D.chains[o.E], inf = prof[o.E] && prof[o.E].info[o.k];
      if (!inf) return null;
      const d = [Math.cos(inf.phi1), Math.sin(inf.phi1)], n = [-Math.sin(inf.phi1), Math.cos(inf.phi1)];
      const at = (u, v, nn) => { const s2 = o.s + v; const q = [inf.E[0] + d[0] * s2 + n[0] * nn, inf.E[1] + d[1] * s2 + n[1] * nn]; return to3(ch, q[0], q[1], o.w + u); };
      return { o, top: o.local.map(([u, v]) => at(u, v, off)), bot: o.local.map(([u, v]) => at(u, v, -off)) };
    }).filter(Boolean);
    for (const r of D.reliefs || []) {
      const off = h + Math.max(0.04, t * 0.05);
      holes.push({ relief: r, top: r.patch.map(p => [p[0], p[1], off]), bot: r.patch.map(p => [p[0], p[1], -off]) });
    }
    return { pieces, prof, holes };
  }

  // frame of bend for machine placement
  function bendFrame(D, b, prof, ang) {
    const ch = D.chains[b.edge], inf = prof[b.edge].info[b.idx], t = D.t;
    const g = G.rad(Math.max(0, ang[b.id] || 0)), sg = b.sign;
    const nl = f => [-Math.sin(f), Math.cos(f)];
    let inner2;
    const phiMid = inf.phi0 + sg * g / 2;
    if (g < 1e-3) {
      const d = [Math.cos(inf.phi0), Math.sin(inf.phi0)], n0 = nl(inf.phi0);
      inner2 = [inf.S[0] + d[0] * b.Lb / 2 + sg * n0[0] * t / 2, inf.S[1] + d[1] * b.Lb / 2 + sg * n0[1] * t / 2];
    } else {
      const nn = nl(phiMid);
      const M = [inf.C[0] - sg * nn[0] * inf.rho, inf.C[1] - sg * nn[1] * inf.rho];
      inner2 = [M[0] + sg * nn[0] * t / 2, M[1] + sg * nn[1] * t / 2];
    }
    const wc = (ch.w0 + ch.w1) / 2;
    const P = to3(ch, inner2[0], inner2[1], wc);
    const aB = G.mul(ch.a, sg);
    const u2 = [Math.cos(inf.phi0), Math.sin(inf.phi0)], n2 = nl(inf.phi0);
    const uj = [ch.u[0] * u2[0], ch.u[1] * u2[0], u2[1]];
    const m0 = G.mul([ch.u[0] * n2[0], ch.u[1] * n2[0], n2[1]], sg);
    const S3 = to3(ch, inf.S[0], inf.S[1], wc);
    return { P, aB, uj, m0, g, S3, len: ch.blen };
  }

  return { locateFlat, EDGES, FRAME, CORNERS, cornerKey, angledKeys, chainKeys, isAngled, hemStyle, newPart, newFlange, derive, geometry, chainProfile, bendFrame, to3, chooseTooling, kFactor, toolPref, availTools, isChoice, stationsOf, stationLayout, airRadius, solveCal, springback };
})();
