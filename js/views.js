/* Scene building (part, machine, tools), dimension overlays, flat pattern drawing */
'use strict';
const Views = (() => {
  // 2D drawing colours: the same paper-and-ink palette as css/app.css (MOTION.md)
  const PAL = {
    ink: '#16181B', ink2: '#5C6068', mute: '#86857F', line: '#E4E1DA', red: '#D42A20', red2: '#A8211A', blue: '#2156D9', dim: '#1A45AE',
    amber: '#A8580B', zone: '#D9760F', green: '#1B7F45', violet: '#6D45C4', teal: '#0E7C86',
    blueT: '#A9BDEF', blueL: '#E3E9FA', blueXL: '#EEF2FA', redT: '#EFB0AB', redL: '#F9E3E1',
  };
  const COL = {
    metal: [0.77, 0.79, 0.81], film: [0.55, 0.66, 0.93], hit: [0.90, 0.22, 0.17], zone: [0.96, 0.68, 0.32],
    punch: [0.36, 0.38, 0.42], die: [0.28, 0.29, 0.31], red: [0.83, 0.165, 0.125], holder: [0.20, 0.21, 0.24], gauge: [0.98, 0.78, 0.10],
    line: [0.12, 0.14, 0.17], lineL: [0.35, 0.38, 0.42],
  };
  // ---------- part ----------
  function buildPart(B, D, geo, T, o = {}) {
    const film = D.part.film;
    const tf = p => T ? G.tApply(T, p) : p;
    for (const pc of geo.pieces) {
      if (pc.poly) { basePoly(B, pc, tf, film, o.hits && o.hits.has(pc)); continue; }
      const c = pc.c.map(tf);
      const hit = o.hits && o.hits.has(pc);
      const zone = o.zoneBend && pc.chain === o.zoneBend.edge && pc.reg === o.zoneBend.idx + 0.5;
      const base = hit ? COL.hit : zone ? COL.zone : COL.metal;
      const top = hit ? COL.hit : film === 'top' ? COL.film : base, bot = hit ? COL.hit : film === 'bottom' ? COL.film : base;
      B.quad(c[0], c[1], c[5], c[4], top);
      B.quad(c[3], c[2], c[6], c[7], bot);
      B.quad(c[0], c[1], c[2], c[3], base);
      B.quad(c[4], c[5], c[6], c[7], base);
      const isBase = pc.chain === 'base';
      if (isBase || pc.last) B.quad(c[1], c[2], c[6], c[5], base);
      if (isBase) B.quad(c[0], c[3], c[7], c[4], base);
      const L = COL.line;
      B.line(c[0], c[1], L); B.line(c[3], c[2], L); B.line(c[4], c[5], L); B.line(c[7], c[6], L);
      if (isBase) { B.line(c[0], c[4], L); B.line(c[3], c[7], L); B.line(c[1], c[5], L); B.line(c[2], c[6], L); B.line(c[0], c[3], L); B.line(c[1], c[2], L); B.line(c[4], c[7], L); B.line(c[5], c[6], L); }
      else if (pc.kind === 'flat') {
        B.line(c[0], c[4], L); B.line(c[3], c[7], L); B.line(c[1], c[5], L); B.line(c[2], c[6], L);
        if (pc.last) { B.line(c[1], c[2], L); B.line(c[5], c[6], L); }
      }
    }
    // holes: dark patch on both faces + outline
    const HC = [0.13, 0.14, 0.16];
    for (const hl of geo.holes || []) {
      for (const P of [hl.top, hl.bot]) {
        const Q = P.map(tf), c0 = Q.reduce((s, p) => [s[0] + p[0] / Q.length, s[1] + p[1] / Q.length, s[2] + p[2] / Q.length], [0, 0, 0]);
        for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; B.tri(c0, a, b, HC); B.line(a, b, COL.line); }
      }
    }
  }
  // base with cut corners: polygon prism
  function basePoly(B, pc, tf, film, hit) {
    const P = pc.poly, n = P.length, t2 = pc.c[0][2];
    const top = P.map(p => tf([p[0], p[1], t2])), bot = P.map(p => tf([p[0], p[1], -t2]));
    const base = hit ? COL.hit : COL.metal, ct = hit ? COL.hit : film === 'top' ? COL.film : base, cb = hit ? COL.hit : film === 'bottom' ? COL.film : base;
    for (const tr of G.triangulate(P)) {
      const idx = tr.map(q => P.findIndex(p => p[0] === q[0] && p[1] === q[1]));
      B.tri(top[idx[0]], top[idx[1]], top[idx[2]], ct); B.tri(bot[idx[0]], bot[idx[2]], bot[idx[1]], cb);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      B.quad(top[i], top[j], bot[j], bot[i], base);
      B.line(top[i], top[j], COL.line); B.line(bot[i], bot[j], COL.line);
    }
  }
  function bboxOf(geo, T) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const pc of geo.pieces) for (let p of pc.c) {
      if (T) p = G.tApply(T, p);
      for (let k = 0; k < 3; k++) { if (p[k] < b[k]) b[k] = p[k]; if (p[k] > b[k + 3]) b[k + 3] = p[k]; }
    }
    return b;
  }

  // ---------- machine & tools for a step ----------
  function buildMachine(B, D, step, punchZ, gauge) {
    // offset (joggle) tools are drawn with the real offset height
    const jh = step.op && step.op.kind === 'jog' ? step.op.bend.jog.H : null;
    const ps = Tools.punchShape(jh ? Object.assign({}, step.punch, { jogH: jh }) : step.punch), ds = Tools.dieShape(jh ? Object.assign({}, step.die, { jogH: jh }) : step.die);
    const H = step.punch.height;
    // punch segments
    let x = step.punchX[0];
    const parts = step.punchSegs.parts.length ? step.punchSegs.parts : [{ len: step.punchSegs.sum }];
    for (const s of parts) { B.extrudeYZ(ps.outline, x + 0.4, x + s.len - 0.4, COL.punch, 0, punchZ, COL.lineL); x += s.len; }
    // die
    x = step.dieX[0];
    const dparts = step.dieSegs.parts.length ? step.dieSegs.parts : [{ len: step.dieSegs.sum }];
    for (const s of dparts) { B.extrudeYZ(ds.outline, x + 0.4, x + s.len - 0.4, COL.die, 0, 0, COL.lineL); x += s.len; }
    // backgauge fingers
    if (gauge != null && isFinite(gauge)) {
      const half = Math.max(30, (step.dieX[1] - step.dieX[0]) / 2 - 60);
      const xs = step.fingers && step.fingers.length ? step.fingers : [-half, half];
      const R = step.R || 0, fh = Tools.lib.machine.fingerH || 30;
      for (const fx of xs) {
        const f = [[0, R], [25, R], [25, R + fh], [0, R + fh]].map(p => [p[0] + gauge, p[1]]);
        B.extrudeYZ(f, fx - 12, fx + 12, COL.gauge, 0, 0, COL.line);
        B.extrudeYZ([[gauge + 25, -40], [gauge + 60, -40], [gauge + 60, R + fh], [gauge + 25, R + fh]], fx - 15, fx + 15, [0.3, 0.3, 0.32], 0, 0);
      }
    }
  }
  function buildMachineBody(B, step, punchZ, span) {
    const ds = Tools.dieShape(step.die), H = step.punch.height, m = Tools.lib.machine;
    const x0 = -span, x1 = span;
    const box = (y0, y1, z0, z1) => [[y0, z0], [y1, z0], [y1, z1], [y0, z1]];
    B.extrudeYZ(box(-m.clampW / 2, m.clampW / 2, punchZ + H, punchZ + H + 110), x0, x1, COL.red);
    B.extrudeYZ(box(-m.holderW / 2, m.holderW / 2, -ds.Hd - 70, -ds.Hd), x0, x1, COL.holder);
  }

  // ---------- dimensions ----------
  function dimsFor(D, geo) {
    const dims = [], labels = [], p = D.part, t = D.t;
    const bb = bboxOf(geo);
    const W = bb[3] - bb[0], Dp = bb[4] - bb[1], Hh = bb[5] - bb[2];
    const f = v => (Math.round(v * 10) / 10).toString();
    // overall
    const z0 = bb[2], z1 = bb[5], x0 = bb[0], x1 = bb[3], y0 = bb[1], y1 = bb[4];
    dims.push({ a: [x0, y0, z0], b: [x1, y0, z0], off: [0, 0, -1], text: f(W), views: ['front'], lvl: 2, cls: 'ov' });
    dims.push({ a: [x0, y0, z0], b: [x1, y0, z0], off: [0, -1, 0], text: f(W), views: ['top', 'iso'], lvl: 2, cls: 'ov' });
    dims.push({ a: [x1, y0, z0], b: [x1, y1, z0], off: [1, 0, 0], text: f(Dp), views: ['top', 'iso'], lvl: 2, cls: 'ov' });
    dims.push({ a: [x0, y0, z0], b: [x0, y1, z0], off: [0, 0, -1], text: f(Dp), views: ['side'], lvl: 2, cls: 'ov' });
    if (Hh > t * 1.5) {
      dims.push({ a: [x1, y0, z0], b: [x1, y0, z1], off: [1, 0, 0], text: f(Hh), views: ['front', 'iso'], lvl: 2, cls: 'ov' });
      dims.push({ a: [x0, y1, z0], b: [x0, y1, z1], off: [0, 1, 0], text: f(Hh), views: ['side'], lvl: 2, cls: 'ov' });
    }
    // base (as entered)
    const X = +p.x, Y = +p.y, inner = p.dimMode === 'in';
    if (Math.abs(X - W) > 0.05 || inner) dims.push({ a: [-X / 2, y0, 0], b: [X / 2, y0, 0], off: [0, 0, -1], text: f(X), views: ['front'], lvl: 1 });
    if (Math.abs(Y - Dp) > 0.05 || inner) dims.push({ a: [x0, -Y / 2, 0], b: [x0, Y / 2, 0], off: [0, 0, -1], text: f(Y), views: ['side'], lvl: 1 });
    if (Math.abs(X - W) > 0.05 || inner) dims.push({ a: [-X / 2, -Y / 2, z1], b: [X / 2, -Y / 2, z1], off: [0, -1, 0], text: f(X), views: ['top'], lvl: 1 });
    if (Math.abs(Y - Dp) > 0.05 || inner) dims.push({ a: [-X / 2, -Y / 2, z1], b: [-X / 2, Y / 2, z1], off: [-1, 0, 0], text: f(Y), views: ['top'], lvl: 1 });
    // chain flanges
    for (const E of Model.EDGES) {
      const ch = D.chains[E]; if (!ch.bends.length) continue;
      const pr = geo.prof[E];
      const view = (E === 'F' || E === 'B') ? 'side' : 'front';
      ch.bends.forEach((b, i) => {
        const inf = pr.info[i];
        const dir = [Math.cos(inf.phi1), Math.sin(inf.phi1)];
        const nl = [-Math.sin(inf.phi1), Math.cos(inf.phi1)];
        const a2 = [inf.E[0] - dir[0] * b.ded, inf.E[1] - dir[1] * b.ded];
        const next = ch.bends[i + 1];
        const endS = ch.straights[i] + (next ? next.ded : 0);
        const b2 = [inf.E[0] + dir[0] * endS, inf.E[1] + dir[1] * endS];
        const outer = -b.sign;
        const off2 = [nl[0] * outer, nl[1] * outer];
        const w = (E === 'F' || E === 'R') ? 0 : ch.len; // nearest to the viewer
        const wv = view === 'side' ? (ch.a[0] > 0 ? ch.len : 0) : (ch.a[1] < 0 ? ch.len : 0);
        const A3 = Model.to3(ch, a2[0], a2[1], wv), B3 = Model.to3(ch, b2[0], b2[1], wv);
        const off3 = [ch.u[0] * off2[0], ch.u[1] * off2[0], off2[1]];
        const txt = b.type === 'hem' ? f(b.fl.len) + ' ⟲' : f(b.fl.len);
        dims.push({ a: A3, b: B3, off: off3, text: txt, views: [view, 'iso'], lvl: 0, edge: E });
        // angle label
        if (b.type === 'hem' || Math.abs(b.theta - 90) > 0.05 || b.type === 'radius') {
          const mid = inf.C ? [inf.C[0], inf.C[1]] : inf.S;
          const lbl = b.type === 'hem' ? (b.fl.gap > 0 ? 'HEM ' + b.fl.gap : 'HEM') : f(180 - b.theta) + '°' + (b.type === 'radius' ? ' R' + f(b.r) : '');
          labels.push({ p: Model.to3(ch, mid[0], mid[1], wv), text: lbl, views: [view, 'iso'] });
        }
      });
    }
    return { dims, labels, size: [W, Dp, Hh] };
  }

  function drawDims(ctx, view, dd, name) {
    ctx.save();
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const lvlUse = {};
    for (const d of dd.dims) {
      if (!d.views.includes(name)) continue;
      const pa = view.project(d.a), pb = view.project(d.b);
      if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) < 6) continue;
      const po = view.project(G.add(d.a, G.mul(d.off, 10)));
      let ox = po[0] - pa[0], oy = po[1] - pa[1]; const ol = Math.hypot(ox, oy);
      if (ol < 1e-3) continue; ox /= ol; oy /= ol;
      const key = name + Math.round(ox * 3) + ',' + Math.round(oy * 3) + ',' + d.lvl;
      const dist = 16 + d.lvl * 26;
      const A = [pa[0] + ox * dist, pa[1] + oy * dist], Bp = [pb[0] + ox * dist, pb[1] + oy * dist];
      const col = d.cls === 'ov' ? PAL.dim : PAL.amber;
      ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 1;
      ctx.globalAlpha = 0.55; ctx.beginPath();
      ctx.moveTo(pa[0] + ox * 3, pa[1] + oy * 3); ctx.lineTo(A[0] + ox * 4, A[1] + oy * 4);
      ctx.moveTo(pb[0] + ox * 3, pb[1] + oy * 3); ctx.lineTo(Bp[0] + ox * 4, Bp[1] + oy * 4); ctx.stroke();
      ctx.globalAlpha = 1; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(Bp[0], Bp[1]); ctx.stroke();
      arrow(ctx, Bp, A); arrow(ctx, A, Bp);
      const mx = (A[0] + Bp[0]) / 2, my = (A[1] + Bp[1]) / 2;
      const tw = ctx.measureText(d.text).width + 8;
      ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fillRect(mx - tw / 2, my - 9, tw, 18);
      ctx.fillStyle = col; ctx.fillText(d.text, mx, my);
      lvlUse[key] = 1;
    }
    for (const l of dd.labels) {
      if (!l.views.includes(name)) continue;
      const p = view.project(l.p);
      const tw = ctx.measureText(l.text).width + 10;
      ctx.fillStyle = 'rgba(17,94,89,0.92)'; roundRect(ctx, p[0] - tw / 2, p[1] - 10, tw, 20, 6); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(l.text, p[0], p[1]);
    }
    ctx.restore();
  }
  function arrow(ctx, from, to) {
    const a = Math.atan2(to[1] - from[1], to[0] - from[0]), s = 7;
    ctx.beginPath(); ctx.moveTo(to[0], to[1]);
    ctx.lineTo(to[0] - s * Math.cos(a - 0.35), to[1] - s * Math.sin(a - 0.35));
    ctx.lineTo(to[0] - s * Math.cos(a + 0.35), to[1] - s * Math.sin(a + 0.35)); ctx.closePath(); ctx.fill();
  }
  function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

  // ---------- flat pattern ----------
  function drawFlat(canvas, D, tr) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2), r = canvas.getBoundingClientRect();
    canvas.width = r.width * dpr; canvas.height = r.height * dpr;
    const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    const F = D.flat, [bx0, by0, bx1, by1] = F.box;
    const pad = 54;
    let sx = (r.width - pad * 2) / (bx1 - bx0 || 1), sy = (r.height - pad * 2) / (by1 - by0 || 1);
    // long strips: keep the short side readable (drawing not to scale, dimensions are true)
    let distorted = false;
    const bw = bx1 - bx0 || 1, bh = by1 - by0 || 1;
    if (sx / sy > 1.6 || sy / sx > 1.6) {
      distorted = true;
      if (bw < bh) sx = Math.min(sx, bh * sy * 0.55 / bw); else sy = Math.min(sy, bw * sx * 0.55 / bh);
    } else { sx = sy = Math.min(sx, sy); }
    const sc = Math.min(sx, sy);
    const cx = r.width / 2 - (bx0 + bx1) / 2 * sx, cy = r.height / 2 + (by0 + by1) / 2 * sy;
    const P = p => [cx + p[0] * sx, cy - p[1] * sy];
    if (distorted) { ctx.font = '600 11px system-ui, sans-serif'; ctx.fillStyle = PAL.mute; ctx.textAlign = 'left'; ctx.fillText('≠ scale', 6, 14); }
    // fill via rect cells is complex: draw outline only + light fill bbox
    ctx.fillStyle = PAL.blueXL;
    ctx.lineWidth = 2; ctx.strokeStyle = PAL.ink;
    ctx.beginPath();
    for (const s of F.segs) { const a = P(s[0]), b = P(s[1]); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    ctx.stroke();
    ctx.font = '600 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const bl of F.bendLines) {
      const a = P(bl.a), b = P(bl.b);
      ctx.strokeStyle = bl.sign > 0 ? PAL.blue : PAL.red; ctx.setLineDash([7, 5]); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.setLineDash([]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const txt = (bl.sign > 0 ? '↑' : '↓') + (bl.type === 'hem' ? 'HEM' : Math.round((180 - bl.theta) * 10) / 10 + '°');
      const tw = ctx.measureText(txt).width + 8;
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(m[0] - tw / 2, m[1] - 9, tw, 18);
      ctx.fillStyle = bl.sign > 0 ? PAL.blue : PAL.red; ctx.fillText(txt, m[0], m[1]);
    }
    // holes and cutouts
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 1.5; ctx.fillStyle = '#ffffff';
    for (const h of F.holes || []) {
      ctx.beginPath(); h.poly.forEach((p, i) => { const q = P(p); i ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1]); }); ctx.closePath(); ctx.fill(); ctx.stroke();
    }
    // overall dims
    const dimH = (x0, x1, y, txt) => { const a = P([x0, y]), b = P([x1, y]); const yy = a[1]; line(ctx, a[0], yy, b[0], yy, PAL.dim); arrow(ctx, [b[0], yy], [a[0], yy]); arrow(ctx, [a[0], yy], [b[0], yy]); label(ctx, (a[0] + b[0]) / 2, yy, txt, PAL.dim); };
    const dimV = (y0, y1, x, txt) => { const a = P([x, y0]), b = P([x, y1]); const xx = a[0]; line(ctx, xx, a[1], xx, b[1], PAL.dim); arrow(ctx, [xx, b[1]], [xx, a[1]]); arrow(ctx, [xx, a[1]], [xx, b[1]]); label(ctx, xx, (a[1] + b[1]) / 2, txt, PAL.dim); };
    ctx.fillStyle = PAL.dim;
    dimH(bx0, bx1, by0 - 28 / sy, G.r1(bx1 - bx0) + '');
    dimV(by0, by1, bx1 + 30 / sx, G.r1(by1 - by0) + '');
    // bend line positions along X and Y (ordinate from blank edge)
    const xs = F.bendLines.filter(b => Math.abs(b.a[0] - b.b[0]) < 1e-6).map(b => b.a[0]).sort((a, b) => a - b);
    const ys = F.bendLines.filter(b => Math.abs(b.a[1] - b.b[1]) < 1e-6).map(b => b.a[1]).sort((a, b) => a - b);
    ctx.font = '600 11px system-ui, sans-serif';
    let prev = bx0;
    for (const x of xs.concat([bx1])) { const a = P([prev, by1]), b = P([x, by1]); const yy = a[1] - 18; line(ctx, a[0], yy, b[0], yy, PAL.amber); tick(ctx, a[0], yy); tick(ctx, b[0], yy); label(ctx, (a[0] + b[0]) / 2, yy, G.r1(x - prev) + '', PAL.amber); prev = x; }
    prev = by0;
    for (const y of ys.concat([by1])) { const a = P([bx0, prev]), b = P([bx0, y]); const xx = a[0] - 20; line(ctx, xx, a[1], xx, b[1], PAL.amber); tick(ctx, xx, a[1], 1); tick(ctx, xx, b[1], 1); label(ctx, xx, (a[1] + b[1]) / 2, G.r1(y - prev) + '', PAL.amber); prev = y; }
  }
  function line(ctx, x0, y0, x1, y1, c) { ctx.strokeStyle = c; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.fillStyle = c; }
  function tick(ctx, x, y, v) { ctx.beginPath(); if (v) { ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y); } else { ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5); } ctx.stroke(); }
  function label(ctx, x, y, txt, c) { const tw = ctx.measureText(txt).width + 8; ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fillRect(x - tw / 2, y - 9, tw, 18); ctx.fillStyle = c; ctx.fillText(txt, x, y); }

  // ---------- DXF export of flat pattern ----------
  function flatDXF(D) {
    const L = [];
    const ent = (layer, a, b) => L.push('0', 'LINE', '8', layer, '10', a[0].toFixed(3), '20', a[1].toFixed(3), '30', '0', '11', b[0].toFixed(3), '21', b[1].toFixed(3), '31', '0');
    const [x0, y0] = D.flat.box;
    const sh = p => [p[0] - x0, p[1] - y0];
    D.flat.segs.forEach(s => ent('OUTLINE', sh(s[0]), sh(s[1])));
    D.flat.bendLines.forEach(b => {
      ent(b.sign > 0 ? 'BEND_UP' : 'BEND_DOWN', sh(b.a), sh(b.b));
      // SolidWorks-style bend note on the line: "UP 90.00%%d R 0.48"
      const bend = D.bends.find(x => x.id === b.id), m = sh([(b.a[0] + b.b[0]) / 2, (b.a[1] + b.b[1]) / 2]);
      const vert = Math.abs(b.a[0] - b.b[0]) < 1e-6;
      L.push('0', 'TEXT', '8', 'BEND_NOTES', '10', (m[0] + (vert ? 1 : 0)).toFixed(3), '20', (m[1] + (vert ? 0 : 1)).toFixed(3), '30', '0', '40', '3',
        '1', `${b.sign > 0 ? 'UP' : 'DOWN'} ${b.theta.toFixed(2)}%%d R ${bend ? bend.r.toFixed(2) : '0'}`, '50', vert ? '90' : '0');
    });
    for (const h of D.flat.holes || []) {
      if (h.round) { const c = sh(h.c); L.push('0', 'CIRCLE', '8', 'OUTLINE', '10', c[0].toFixed(3), '20', c[1].toFixed(3), '30', '0', '40', h.hw.toFixed(3)); }
      else h.poly.forEach((p, i) => ent('OUTLINE', sh(p), sh(h.poly[(i + 1) % h.poly.length])));
    }
    const hdr = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC'];
    return [...hdr, '0', 'SECTION', '2', 'ENTITIES', ...L, '0', 'ENDSEC', '0', 'EOF'].join('\n');
  }

  return { PAL, COL, buildPart, buildMachine, buildMachineBody, bboxOf, dimsFor, drawDims, drawFlat, flatDXF, roundRect };
})();
