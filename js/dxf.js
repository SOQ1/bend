/* DXF flat-pattern import: parse DXF -> outline + bend lines + notes -> hand-input part model */
'use strict';
const DXF = (() => {
  // ---------------- parser ----------------
  function pairs(text) {
    const L = text.split(/\r?\n/), out = [];
    for (let i = 0; i + 1 < L.length; i += 2) out.push([parseInt(L[i].trim(), 10), L[i + 1].replace(/\s+$/, '')]);
    return out;
  }
  const BENDLT = /dash|center|phantom|hidden|dot|divide|bend/i;

  function parse(text) {
    const P = pairs(text);
    const layers = {}, blocks = {};
    let units = 4, i = 0;
    const res = { segs: [], texts: [], circles: 0, circleList: [], units, warns: [] };
    // read one entity starting at P[i] (code 0). returns {type, g: [[code,val]...]}
    function readEnt() {
      const type = P[i][1]; const g = []; i++;
      while (i < P.length && P[i][0] !== 0) { g.push(P[i]); i++; }
      return { type, g };
    }
    const val = (g, c, d) => { const f = g.find(p => p[0] === c); return f ? f[1] : d; };
    const num = (g, c, d = 0) => { const v = parseFloat(val(g, c, d)); return Number.isNaN(v) ? d : v; };

    // collect entity lists per section
    let section = null, curBlock = null;
    const entities = [];
    while (i < P.length) {
      const [c, v] = P[i];
      if (c !== 0) { i++; continue; }
      if (v === 'SECTION') { i++; section = P[i] && P[i][1]; i++; continue; }
      if (v === 'ENDSEC') { section = null; i++; continue; }
      if (v === 'EOF') break;
      const e = readEnt();
      if (section === 'HEADER') continue;
      if (section === 'TABLES') {
        if (e.type === 'LAYER') layers[val(e.g, 2, '0')] = { lt: val(e.g, 6, 'CONTINUOUS'), color: num(e.g, 62, 7) };
        continue;
      }
      if (section === 'BLOCKS') {
        if (e.type === 'BLOCK') { curBlock = { name: val(e.g, 2, ''), base: [num(e.g, 10), num(e.g, 20)], ents: [] }; blocks[curBlock.name] = curBlock; }
        else if (e.type === 'ENDBLK') curBlock = null;
        else if (curBlock) curBlock.ents.push(e);
        continue;
      }
      if (section === 'ENTITIES') entities.push(e);
    }
    // header units ($INSUNITS)
    const hi = P.findIndex(p => p[0] === 9 && p[1] === '$INSUNITS');
    if (hi >= 0 && P[hi + 1]) units = parseInt(P[hi + 1][1], 10) || 4;
    const us = units === 1 ? 25.4 : units === 5 ? 10 : units === 6 ? 1000 : 1;
    res.units = units;

    const ltOf = (g) => {
      const lay = val(g, 8, '0'); let lt = val(g, 6, 'BYLAYER');
      if (/bylayer/i.test(lt)) lt = (layers[lay] && layers[lay].lt) || 'CONTINUOUS';
      return { layer: lay, lt };
    };
    function emit(list, X, depth) {
      if (depth > 6) return;
      for (let k = 0; k < list.length; k++) {
        const e = list[k], g = e.g, info = ltOf(g);
        const seg = (a, b) => res.segs.push({ a: X(a), b: X(b), ...info });
        switch (e.type) {
          case 'LINE': seg([num(g, 10), num(g, 20)], [num(g, 11), num(g, 21)]); break;
          case 'LWPOLYLINE': {
            const pts = [], bul = []; let cur = null;
            for (const [c, v] of g) {
              if (c === 10) { cur = [parseFloat(v), 0]; pts.push(cur); bul.push(0); }
              else if (c === 20 && cur) cur[1] = parseFloat(v);
              else if (c === 42 && cur) bul[bul.length - 1] = parseFloat(v);
            }
            const closed = (parseInt(val(g, 70, 0), 10) & 1) === 1;
            polyline(pts, bul, closed, seg);
            break;
          }
          case 'POLYLINE': {
            const pts = [], bul = [];
            const closed = (parseInt(val(g, 70, 0), 10) & 1) === 1;
            while (k + 1 < list.length && list[k + 1].type === 'VERTEX') { k++; const vg = list[k].g; pts.push([num(vg, 10), num(vg, 20)]); bul.push(num(vg, 42)); }
            if (k + 1 < list.length && list[k + 1].type === 'SEQEND') k++;
            polyline(pts, bul, closed, seg);
            break;
          }
          case 'ARC': {
            const c = [num(g, 10), num(g, 20)], r = num(g, 40);
            let a0 = G.rad(num(g, 50)), a1 = G.rad(num(g, 51)); if (a1 <= a0) a1 += Math.PI * 2;
            const n = Math.max(2, Math.ceil((a1 - a0) / 0.2));
            for (let j = 0; j < n; j++) {
              const t0 = a0 + (a1 - a0) * j / n, t1 = a0 + (a1 - a0) * (j + 1) / n;
              seg([c[0] + r * Math.cos(t0), c[1] + r * Math.sin(t0)], [c[0] + r * Math.cos(t1), c[1] + r * Math.sin(t1)]);
            }
            break;
          }
          case 'CIRCLE': { res.circles++; const c = X([num(g, 10), num(g, 20)]), q = X([num(g, 10) + num(g, 40), num(g, 20)]); res.circleList.push({ c, r: Math.hypot(q[0] - c[0], q[1] - c[1]) }); break; }
          case 'TEXT': case 'MTEXT': case 'ATTRIB': {
            let s = '';
            for (const [c, v] of g) if (c === 1 || c === 3) s += v;
            s = s.replace(/%%[dD]/g, '°').replace(/\\P/g, ' ').replace(/\{\\[^;]*;/g, '').replace(/[{}]/g, '').replace(/\\[A-Za-z][^;]*;/g, '').replace(/\\U\+00B0/gi, '°');
            const p = X([num(g, 10), num(g, 20)]);
            res.texts.push({ p, s: s.trim(), layer: info.layer });
            break;
          }
          case 'INSERT': {
            const b = blocks[val(g, 2, '')]; if (!b) break;
            const ip = [num(g, 10), num(g, 20)], sx = num(g, 41, 1), sy = num(g, 42, 1), rot = G.rad(num(g, 50, 0));
            const c = Math.cos(rot), s = Math.sin(rot);
            const X2 = p => { const x = (p[0] - b.base[0]) * sx, y = (p[1] - b.base[1]) * sy; return X([ip[0] + x * c - y * s, ip[1] + x * s + y * c]); };
            emit(b.ents, X2, depth + 1);
            break;
          }
        }
      }
    }
    emit(entities, p => [p[0] * us, p[1] * us], 0);
    res.layers = Object.keys(layers);
    res.layerNames = [...new Set(res.segs.map(s => s.layer))];
    return res;
  }
  function polyline(pts, bul, closed, seg) {
    const n = pts.length; if (n < 2) return;
    const m = closed ? n : n - 1;
    for (let j = 0; j < m; j++) {
      const a = pts[j], b = pts[(j + 1) % n], bu = bul[j] || 0;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-9) continue; // repeated vertex
      if (Math.abs(bu) < 1e-9) { seg(a, b); continue; }
      // bulge arc -> short segments
      const th = 4 * Math.atan(bu), d = Math.hypot(b[0] - a[0], b[1] - a[1]), r = d / (2 * Math.sin(th / 2));
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, h = r * Math.cos(th / 2);
      const nx = -(b[1] - a[1]) / d, ny = (b[0] - a[0]) / d;
      const cx = mx + nx * h * Math.sign(bu) * Math.sign(r), cy = my + ny * h * Math.sign(bu) * Math.sign(r);
      const s0 = Math.atan2(a[1] - cy, a[0] - cx);
      const k = Math.max(2, Math.ceil(Math.abs(th) / 0.2));
      let prev = a;
      for (let q = 1; q <= k; q++) { const t = s0 + th * q / k; const p = q === k ? b : [cx + Math.abs(r) * Math.cos(t), cy + Math.abs(r) * Math.sin(t)]; seg(prev, p); prev = p; }
    }
  }

  // ---------------- detection ----------------
  // which segments are bend lines. mode: 'auto' or a layer name
  function classify(R, mode) {
    const isBend = s => mode && mode !== 'auto' ? s.layer === mode : (/bend/i.test(s.layer) || BENDLT.test(s.lt));
    let bends = R.segs.filter(isBend), outline = R.segs.filter(s => !isBend(s));
    if (mode === 'auto' && !bends.length) {
      // fallback: lines fully inside the outline bbox touching it at both ends are often bend lines on layer 0
      const bb = bbox(outline);
      const inner = outline.filter(s => {
        const st = Math.abs(s.a[0] - s.b[0]) < 1e-3 || Math.abs(s.a[1] - s.b[1]) < 1e-3;
        const onEdge = p => Math.abs(p[0] - bb[0]) < 1e-3 || Math.abs(p[0] - bb[2]) < 1e-3 || Math.abs(p[1] - bb[1]) < 1e-3 || Math.abs(p[1] - bb[3]) < 1e-3;
        const mid = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
        return st && !onEdge(mid) && Math.hypot(s.a[0] - s.b[0], s.a[1] - s.b[1]) > 5;
      });
      if (inner.length && inner.length < 30) { bends = []; } // ambiguous: let the user choose a layer
    }
    return { bends, outline };
  }
  // join segments into closed loops by matching end points
  function chainLoops(segs) {
    const key = p => Math.round(p[0] * 20) + ',' + Math.round(p[1] * 20);
    const at = new Map();
    segs.forEach((s, i) => { for (const p of [s.a, s.b]) { const k = key(p); if (!at.has(k)) at.set(k, []); at.get(k).push(i); } });
    const used = new Set(), loops = [];
    segs.forEach((s0, i0) => {
      if (used.has(i0)) return;
      const loop = [s0]; used.add(i0);
      let end = s0.b, guard = 0;
      while (key(end) !== key(s0.a) && guard++ < 100000) {
        const nx = (at.get(key(end)) || []).find(j => !used.has(j));
        if (nx == null) break;
        used.add(nx); const s = segs[nx];
        const flip = key(s.a) !== key(end);
        loop.push(flip ? { ...s, a: s.b, b: s.a } : s); end = flip ? s.a : s.b;
      }
      if (key(end) === key(s0.a) && loop.length >= 3) loops.push(loop);
    });
    return loops;
  }
  function bbox(segs) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const s of segs) for (const p of [s.a, s.b]) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); }
    return b;
  }
  const NOTE = /(UP|DOWN|DN|ДЭЭШ|ДООШ)\s*([0-9]+(?:[.,][0-9]+)?)?\s*(?:°|%%[dD])?\s*(?:R\s*=?\s*([0-9]+(?:[.,][0-9]+)?))?/i;
  function parseNote(s) {
    const m = s.match(NOTE); if (!m) return null;
    const dir = /^(UP|ДЭЭШ)$/i.test(m[1]) ? 'up' : 'down';
    return { dir, bendAngle: m[2] ? parseFloat(m[2].replace(',', '.')) : null, r: m[3] ? parseFloat(m[3].replace(',', '.')) : null };
  }

  // Detect bend lines, align to axes, attach notes. Returns analysis used by the review UI.
  function analyze(R, mode = 'auto') {
    const warns = [];
    let { bends, outline } = classify(R, mode);
    if (!outline.length) return { error: 'noOutline' };
    // rotation: align the longest outline edge to an axis (a diagonal bend line then shows as diagonal)
    const ref = outline.slice().sort((p, q) => Math.hypot(q.b[0] - q.a[0], q.b[1] - q.a[1]) - Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]))[0];
    let ang = Math.atan2(ref.b[1] - ref.a[1], ref.b[0] - ref.a[0]);
    ang = ang - Math.round(ang / (Math.PI / 2)) * (Math.PI / 2);
    const c = Math.cos(-ang), s = Math.sin(-ang);
    const rotP = p => [p[0] * c - p[1] * s, p[0] * s + p[1] * c];
    const rotS = q => ({ ...q, a: rotP(q.a), b: rotP(q.b) });
    bends = bends.map(rotS); outline = outline.map(rotS);
    const texts = R.texts.map(t => ({ ...t, p: rotP(t.p) }));
    const bb = bbox(outline);
    // normalize to blank origin
    const sh = p => [p[0] - bb[0], p[1] - bb[1]];
    bends = bends.map(q => ({ ...q, a: sh(q.a), b: sh(q.b) })); outline = outline.map(q => ({ ...q, a: sh(q.a), b: sh(q.b) }));
    texts.forEach(t => t.p = sh(t.p));
    const W = bb[2] - bb[0], H = bb[3] - bb[1];
    // group bend segments into lines (same axis + same position)
    const lines = [];
    for (const q of bends) {
      const dx = Math.abs(q.b[0] - q.a[0]), dy = Math.abs(q.b[1] - q.a[1]);
      if (Math.hypot(dx, dy) < 1) continue;
      let axis;
      if (dx < 0.05 * Math.max(dy, 1) && dx < 0.5) axis = 'v'; else if (dy < 0.05 * Math.max(dx, 1) && dy < 0.5) axis = 'h';
      else { warns.push('diagonal'); continue; }
      const pos = axis === 'v' ? (q.a[0] + q.b[0]) / 2 : (q.a[1] + q.b[1]) / 2;
      const lo = axis === 'v' ? Math.min(q.a[1], q.b[1]) : Math.min(q.a[0], q.b[0]), hi = axis === 'v' ? Math.max(q.a[1], q.b[1]) : Math.max(q.a[0], q.b[0]);
      const L = lines.find(l => l.axis === axis && Math.abs(l.pos - pos) < 0.05);
      if (L) { L.lo = Math.min(L.lo, lo); L.hi = Math.max(L.hi, hi); L.layers.add(q.layer); L.iv.push([lo, hi]); }
      else lines.push({ axis, pos, lo, hi, layers: new Set([q.layer]), iv: [[lo, hi]] });
    }
    // notes & layer-name directions
    const used = new Set();
    for (const l of lines) {
      const lay = [...l.layers].join(' ');
      l.dir = /down|dn/i.test(lay) ? 'down' : 'up'; l.dirSrc = /up|down|dn/i.test(lay) ? 'layer' : 'default';
      l.bendAngle = 90; l.r = null; l.src = l.dirSrc;
      // nearest note text
      let best = null, bd = Infinity;
      texts.forEach((t, ti) => {
        const n = parseNote(t.s); if (!n || used.has(ti)) return;
        const along = l.axis === 'v' ? t.p[1] : t.p[0], across = Math.abs((l.axis === 'v' ? t.p[0] : t.p[1]) - l.pos);
        const out = Math.max(0, l.lo - along, along - l.hi);
        const d = across + out * 0.5;
        if (d < bd) { bd = d; best = { n, ti }; }
      });
      if (best && bd < 40) {
        used.add(best.ti);
        l.dir = best.n.dir; if (best.n.bendAngle != null) l.bendAngle = best.n.bendAngle; l.r = best.n.r; l.src = 'note';
      }
    }
    lines.sort((p, q) => p.axis.localeCompare(q.axis) || p.pos - q.pos);
    // holes: circles, and closed loops inside the blank (rectangles or round)
    const shp = p => sh(rotP(p));
    const holes = (R.circleList || []).map(c => ({ shape: 'round', c: shp(c.c), d: 2 * c.r }));
    const loops = chainLoops(outline);
    let outer = null, ob = -1;
    for (const L of loops) { const b = bbox(L); const a = (b[2] - b[0]) * (b[3] - b[1]); if (a > ob) { ob = a; outer = L; } }
    for (const L of loops) {
      if (L === outer) continue;
      const b = bbox(L), w = b[2] - b[0], h = b[3] - b[1], c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
      const axisRect = L.length === 4 && L.every(q => Math.abs(q.a[0] - q.b[0]) < 0.01 || Math.abs(q.a[1] - q.b[1]) < 0.01);
      const roundish = L.length >= 8 && Math.abs(w - h) < 0.02 * Math.max(w, h) && L.every(q => Math.abs(Math.hypot(q.a[0] - c[0], q.a[1] - c[1]) - w / 2) < 0.02 * w + 0.05);
      if (axisRect) holes.push({ shape: 'rect', c, w, h });
      else if (roundish) holes.push({ shape: 'round', c, d: (w + h) / 2 });
      else warns.push('cutoutSkip');
    }
    return { W, H, lines, outline: outer || outline, texts, warns: [...new Set(warns)], holes, layerNames: R.layerNames };
  }

  // ---------------- blank -> part model ----------------
  function toPart(A, base) {
    const warns = [];
    const vs = A.lines.filter(l => l.axis === 'v'), hs = A.lines.filter(l => l.axis === 'h');
    // pick base gap on one axis: gap containing the other axis' bend-line centers, else widest
    function gap(list, W, others) {
      const b = [0, ...list.map(l => l.pos), W];
      let k = -1;
      if (others.length) {
        const mids = others.map(o => (o.lo + o.hi) / 2), votes = new Array(b.length - 1).fill(0);
        mids.forEach(m => { for (let j = 0; j < b.length - 1; j++) if (m > b[j] && m < b[j + 1]) votes[j]++; });
        const mx = Math.max(...votes); if (mx > 0) k = votes.indexOf(mx);
      }
      if (k < 0) { let w = -1; for (let j = 0; j < b.length - 1; j++) if (b[j + 1] - b[j] > w) { w = b[j + 1] - b[j]; k = j; } }
      return { g0: b[k], g1: b[k + 1], lowList: list.filter(l => l.pos <= b[k] + 1e-6).reverse(), highList: list.filter(l => l.pos >= b[k + 1] - 1e-6) };
    }
    const gx = gap(vs, A.W, hs), gy = gap(hs, A.H, vs);
    // bend lines not crossing the base strip on the other axis are secondary flanges -> unsupported
    const inside = (l, g) => (l.lo + l.hi) / 2 > g.g0 - 1e-6 && (l.lo + l.hi) / 2 < g.g1 + 1e-6;
    const keepV = l => !hs.length || inside(l, gy), keepH = l => !vs.length || inside(l, gx);
    const chainsDef = {
      L: { list: gx.lowList.filter(keepV), q: l => gx.g0 - l.pos, edge: gx.g0 },
      R: { list: gx.highList.filter(keepV), q: l => l.pos - gx.g1, edge: A.W - gx.g1 },
      F: { list: gy.lowList.filter(keepH), q: l => gy.g0 - l.pos, edge: gy.g0 },
      B: { list: gy.highList.filter(keepH), q: l => l.pos - gy.g1, edge: A.H - gy.g1 },
    };
    const dropped = A.lines.length - Object.values(chainsDef).reduce((s, c) => s + c.list.length, 0);
    if (dropped > 0) warns.push('secondary');

    const p = Model.newPart();
    Object.assign(p, { material: base.material, t: base.t, film: base.film, dimMode: 'out', name: base.name || '', relief: { type: 'none', size: 0 } });
    for (const E of Model.EDGES) {
      const cd = chainsDef[E];
      p.edges[E] = {
        fl: cd.list.map(l => {
          const incl = G.clamp(180 - (l.bendAngle != null ? l.bendAngle : 90), 0, 179.5);
          const isHem = l.bendAngle != null && l.bendAngle >= 179;
          const f = Model.newFlange(10);
          f.dir = l.dir; f.angle = isHem ? 0 : G.r2(incl);
          if (isHem) f.type = 'hem';
          else if (l.r != null && l.r >= 15) { f.type = 'radius'; f.radius = l.r; }
          f._line = l;
          return f;
        }), ext0: 0, ext1: 0,
      };
    }
    // iterate: lengths depend on r/K/Lb which depend on tools chosen from lengths
    const LB = {};
    for (let it = 0; it < 5; it++) {
      for (const E of Model.EDGES) {
        const cd = chainsDef[E], fls = p.edges[E].fl;
        const qs = cd.list.map(cd.q), qE = cd.edge;
        fls.forEach((f, i) => {
          const b = LB[E + i] || { Lb: 0, ded: 0 }, nb = LB[E + (i + 1)] || { Lb: 0, ded: 0 };
          const hasNext = i + 1 < fls.length;
          const s = (hasNext ? qs[i + 1] : qE) - qs[i] - b.Lb / 2 - (hasNext ? nb.Lb / 2 : 0);
          f.len = G.r2(s + b.ded + (hasNext ? nb.ded : 0));
        });
      }
      const d = E => LB[E + 0] || { Lb: 0, ded: 0 };
      const has = E => p.edges[E].fl.length > 0;
      p.x = G.r2((gx.g1 - gx.g0) - (has('L') ? d('L').Lb / 2 : 0) - (has('R') ? d('R').Lb / 2 : 0) + (has('L') ? d('L').ded : 0) + (has('R') ? d('R').ded : 0));
      p.y = G.r2((gy.g1 - gy.g0) - (has('F') ? d('F').Lb / 2 : 0) - (has('B') ? d('B').Lb / 2 : 0) + (has('F') ? d('F').ded : 0) + (has('B') ? d('B').ded : 0));
      const D = Model.derive(stripPart(p));
      D.bends.forEach(b => { LB[b.id] = { Lb: b.Lb, ded: b.ded }; });
    }
    // flange width (ext) from bend-line extent vs base flat side
    const d = E => LB[E + 0] || { Lb: 0 };
    const has = E => p.edges[E].fl.length > 0;
    const xL = gx.g0 + (has('L') ? d('L').Lb / 2 : 0), xR = gx.g1 - (has('R') ? d('R').Lb / 2 : 0);
    const yF = gy.g0 + (has('F') ? d('F').Lb / 2 : 0), yB = gy.g1 - (has('B') ? d('B').Lb / 2 : 0);
    const cl = v => Math.abs(v) < 0.05 ? 0 : G.r2(v);
    const setExt = (E, e0, e1) => { if (has(E)) { p.edges[E].ext0 = cl(e0); p.edges[E].ext1 = cl(e1); } };
    const l1 = E => p.edges[E].fl[0] && p.edges[E].fl[0]._line;
    if (has('R')) setExt('R', l1('R').hi - yB, yF - l1('R').lo);
    if (has('L')) setExt('L', yF - l1('L').lo, l1('L').hi - yB);
    if (has('F')) setExt('F', l1('F').hi - xR, xL - l1('F').lo);
    if (has('B')) setExt('B', xL - l1('B').lo, l1('B').hi - xR);
    // tabs: gaps along the first bend line of an edge
    for (const E of Model.EDGES) {
      const l = l1(E); if (!l || !l.iv) continue;
      const iv = l.iv.slice().sort((p, q) => p[0] - q[0]), m = [];
      for (const v of iv) { if (m.length && v[0] <= m[m.length - 1][1] + 1) m[m.length - 1][1] = Math.max(m[m.length - 1][1], v[1]); else m.push(v.slice()); }
      if (m.length < 2) continue;
      const fromHi = E === 'R' || E === 'F';
      p.edges[E].tabs = m.map(v => ({ s: G.r2(fromHi ? l.hi - v[1] : v[0] - l.lo), w: G.r2(v[1] - v[0]) })).sort((a, b) => a.s - b.s);
    }
    // corner cuts: the outline misses the base corner and meets both base edges at the same distance
    const outl = A.outline || [];
    const corners = {};
    const bc = { FL: [xL, yF], FR: [xR, yF], BR: [xR, yB], BL: [xL, yB] };
    for (const k of Model.CORNERS) {
      const V = bc[k];
      const pts = outl.flatMap(q => [q.a, q.b]);
      const onSeg = q => { const ab = [q.b[0] - q.a[0], q.b[1] - q.a[1]], L2 = ab[0] * ab[0] + ab[1] * ab[1] || 1; const tt = G.clamp(((V[0] - q.a[0]) * ab[0] + (V[1] - q.a[1]) * ab[1]) / L2, 0, 1); return Math.hypot(q.a[0] + ab[0] * tt - V[0], q.a[1] + ab[1] * tt - V[1]) < 0.05; };
      if (outl.some(onSeg)) continue; // the outline passes through the corner: not cut
      // corner relief: two flanges meet here and the outline goes round the corner on both flange ends
      if (p.edges[k[0]].fl.length && p.edges[k[1]].fl.length) {
        const along = E => { const u = Model.FRAME[E].u; return pts.filter(q => Math.abs((q[0] - V[0]) * u[1] - (q[1] - V[1]) * u[0]) < 0.05 && (q[0] - V[0]) * u[0] + (q[1] - V[1]) * u[1] > 0.05).map(q => Math.hypot(q[0] - V[0], q[1] - V[1])); };
        const d1 = along(k[0]), d2 = along(k[1]);
        if (d1.length && d2.length) {
          const s1 = Math.min(...d1), s2 = Math.min(...d2);
          if (Math.abs(s1 - s2) < 0.3) {
            const s = (s1 + s2) / 2, near = outl.filter(q => [q.a, q.b].every(r => Math.hypot(r[0] - V[0], r[1] - V[1]) < s * 1.6));
            if (!p.relief || p.relief.type === 'none') p.relief = { type: near.length > 6 ? 'round' : 'square', size: G.r2(s) };
            continue;
          }
        }
      }
      const dx = Math.sign((xL + xR) / 2 - V[0]), dy = Math.sign((yF + yB) / 2 - V[1]);
      const onX = pts.filter(q => Math.abs(q[1] - V[1]) < 0.05 && (q[0] - V[0]) * dx > 0.05).map(q => Math.abs(q[0] - V[0]));
      const onY = pts.filter(q => Math.abs(q[0] - V[0]) < 0.05 && (q[1] - V[1]) * dy > 0.05).map(q => Math.abs(q[1] - V[1]));
      if (!onX.length || !onY.length) continue;
      const c1 = Math.min(...onX), c2 = Math.min(...onY);
      if (Math.abs(c1 - c2) > 0.5 || c1 > Math.min(xR - xL, yB - yF) / 2) { warns.push('cornerOdd'); continue; }
      const c = (c1 + c2) / 2;
      const inside = outl.filter(q => [q.a, q.b].every(r => (r[0] - V[0]) * dx >= -0.05 && (r[0] - V[0]) * dx <= c + 0.05 && (r[1] - V[1]) * dy >= -0.05 && (r[1] - V[1]) * dy <= c + 0.05));
      corners[k] = { type: inside.length > 2 ? 'round' : 'chamfer', size: G.r2(c) };
    }
    if (Object.keys(corners).length) p.corners = corners;
    // holes: blank coordinates -> flat coordinates of the derived part -> base / flange face
    if (A.holes && A.holes.length) {
      const D = Model.derive(stripPart(p));
      const ox = D.base.xL - xL, oy = D.base.yF - yF;
      p.holes = [];
      for (const h of A.holes) {
        const loc = Model.locateFlat(D, [h.c[0] + ox, h.c[1] + oy]);
        if (!loc) { warns.push('holeOnBend'); continue; }
        const o = { face: loc.face, shape: h.shape, x: G.r2(loc.x), y: G.r2(loc.y) };
        if (h.shape === 'round') o.d = G.r2(h.d);
        else if (loc.face === 'base') { o.w = G.r2(h.w); o.h = G.r2(h.h); }
        else { const ch = D.chains[loc.face[0]], alongX = Math.abs(ch.a[0]) > 0.5; o.w = G.r2(alongX ? h.w : h.h); o.h = G.r2(alongX ? h.h : h.w); }
        p.holes.push(o);
      }
    }
    return { part: stripPart(p), warns, base: { gx, gy } };
  }
  function stripPart(p) {
    const q = JSON.parse(JSON.stringify(p, (k, v) => k === '_line' ? undefined : v));
    return q;
  }
  return { parse, analyze, toPart, parseNote };
})();
