/* Geometry helpers: vectors, rotations, 2D polygons, SAT collision */
'use strict';
const G = (() => {
  const v = (x, y, z) => [x, y, z];
  const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = a => Math.hypot(a[0], a[1], a[2]);
  const norm = a => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const madd = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
  // Rodrigues rotation of vector p about unit axis k by angle th
  function rot(p, k, th) {
    const c = Math.cos(th), s = Math.sin(th), d = dot(k, p) * (1 - c);
    const kx = cross(k, p);
    return [p[0] * c + kx[0] * s + k[0] * d, p[1] * c + kx[1] * s + k[1] * d, p[2] * c + kx[2] * s + k[2] * d];
  }
  // rigid transform: {R: 3x3 rows, t}
  const tIdent = () => ({ R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] });
  const tApply = (T, p) => [dot(T.R[0], p) + T.t[0], dot(T.R[1], p) + T.t[1], dot(T.R[2], p) + T.t[2]];
  const tDir = (T, p) => [dot(T.R[0], p), dot(T.R[1], p), dot(T.R[2], p)];
  // rotation about axis through point
  function tRotAbout(point, axis, th) {
    const ex = rot([1, 0, 0], axis, th), ey = rot([0, 1, 0], axis, th), ez = rot([0, 0, 1], axis, th);
    const R = [[ex[0], ey[0], ez[0]], [ex[1], ey[1], ez[1]], [ex[2], ey[2], ez[2]]];
    const rp = [dot(R[0], point), dot(R[1], point), dot(R[2], point)];
    return { R, t: sub(point, rp) };
  }
  function tMul(A, B) { // A∘B
    const R = [];
    for (let i = 0; i < 3; i++) {
      R.push([0, 1, 2].map(j => A.R[i][0] * B.R[0][j] + A.R[i][1] * B.R[1][j] + A.R[i][2] * B.R[2][j]));
    }
    return { R, t: tApply(A, B.t) };
  }

  // ---------- 2D ----------
  function hull(pts) { // monotone chain, returns CCW
    if (pts.length < 3) return pts.slice();
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 1e-9) lo.pop(); lo.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 1e-9) up.pop(); up.push(q); }
    up.pop(); lo.pop();
    return lo.concat(up);
  }
  function area2(poly) { let a = 0; for (let i = 0; i < poly.length; i++) { const p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
  // ear clipping, returns array of triangles [[p,p,p],...]
  function triangulate(poly) {
    let pts = poly.slice();
    if (area2(pts) < 0) pts.reverse();
    const tris = [];
    const inTri = (p, a, b, c) => {
      const s = (u, v, w) => (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
      return s(a, b, p) > 1e-9 && s(b, c, p) > 1e-9 && s(c, a, p) > 1e-9;
    };
    let guard = 0;
    while (pts.length > 3 && guard++ < 5000) {
      let clipped = false;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[(i + pts.length - 1) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
        const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (cr <= 1e-9) continue;
        let ok = true;
        for (const p of pts) { if (p === a || p === b || p === c) continue; if (inTri(p, a, b, c)) { ok = false; break; } }
        if (!ok) continue;
        tris.push([a, b, c]); pts.splice(i, 1); clipped = true; break;
      }
      if (!clipped) break;
    }
    if (pts.length === 3) tris.push(pts);
    return tris;
  }
  // SAT penetration depth between convex polygons (0 if separated)
  function satDepth(A, B) {
    let min = Infinity;
    for (const P of [A, B]) {
      for (let i = 0; i < P.length; i++) {
        const p = P[i], q = P[(i + 1) % P.length];
        let nx = -(q[1] - p[1]), ny = q[0] - p[0];
        const l = Math.hypot(nx, ny); if (l < 1e-12) continue; nx /= l; ny /= l;
        let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
        for (const r of A) { const d = r[0] * nx + r[1] * ny; if (d < a0) a0 = d; if (d > a1) a1 = d; }
        for (const r of B) { const d = r[0] * nx + r[1] * ny; if (d < b0) b0 = d; if (d > b1) b1 = d; }
        const o = Math.min(a1, b1) - Math.max(a0, b0);
        if (o <= 0) return 0;
        if (o < min) min = o;
      }
    }
    return min;
  }
  function bbox2(P) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const p of P) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; } return [x0, y0, x1, y1]; }

  // subset sum: choose segments (array of {len, name}) to get total in [lo, hi], closest to target. Returns {sum, parts}
  // The reachable sums depend only on the segment set, so they are built once per set and kept sorted.
  // (Sums above `hi` never lead to sums below it, so filtering afterwards gives the same answer as pruning.)
  const sumCache = new Map();
  function segSums(segs) {
    const key = segs.map(x => x.len).join(',');
    let L = sumCache.get(key);
    if (L) return L;
    const best = new Map(); best.set(0, []);
    for (let i = 0; i < segs.length; i++) {
      const entries = Array.from(best.entries());
      for (const [s, parts] of entries) {
        const ns = Math.round((s + segs[i].len) * 10) / 10;
        if (!best.has(ns)) best.set(ns, parts.concat(i));
      }
    }
    let ord = 0;
    L = Array.from(best, ([s, parts]) => ({ s, parts, ord: ord++ })).filter(e => e.s !== 0).sort((a, b) => a.s - b.s);
    if (sumCache.size > 50) sumCache.clear();
    sumCache.set(key, L);
    return L;
  }
  function segFit(segs, lo, hi, target) {
    const L = segSums(segs), lo2 = lo - 1e-6, hi2 = hi + 1e-6;
    // first index with s >= x
    const at = x => { let a = 0, b = L.length; while (a < b) { const m = (a + b) >> 1; if (L[m].s < x) a = m + 1; else b = m; } return a; };
    // the closest allowed sum is the nearest one at or below the target, or at or above it (clamped to [lo, hi])
    const cands = [];
    const i = at(Math.max(target, lo2)); if (i < L.length && L[i].s <= hi2 && L[i].s >= lo2) cands.push(L[i]);
    const j = at(Math.min(target, hi2) + 1e-12) - 1; if (j >= 0 && L[j].s >= lo2 && L[j].s <= hi2) cands.push(L[j]);
    let pick = null;
    // same rule as a scan in build order: closer wins, then fewer pieces, then the one found first
    for (const e of cands.sort((a, b) => a.ord - b.ord)) {
      if (!pick || Math.abs(e.s - target) < Math.abs(pick.s - target) || (Math.abs(e.s - target) === Math.abs(pick.s - target) && e.parts.length < pick.parts.length)) pick = e;
    }
    if (!pick) return null;
    return { sum: pick.s, parts: pick.parts.map(k => segs[k]) };
  }

  const deg = r => r * 180 / Math.PI, rad = d => d * Math.PI / 180;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const r1 = x => Math.round(x * 10) / 10;
  const r2 = x => Math.round(x * 100) / 100;
  return { v, add, sub, mul, dot, cross, len, norm, madd, rot, tIdent, tApply, tDir, tRotAbout, tMul, hull, area2, triangulate, satDepth, bbox2, segFit, deg, rad, clamp, r1, r2 };
})();
