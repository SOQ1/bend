/* Minimal WebGL renderer (no dependencies): flat-shaded meshes + lines, orbit camera, touch controls */
'use strict';
const R3D = (() => {
  const VS = `attribute vec3 p;attribute vec3 n;attribute vec3 c;uniform mat4 mvp;uniform float lit;varying vec3 vc;
  void main(){gl_Position=mvp*vec4(p,1.0);vec3 L1=normalize(vec3(0.35,-0.6,0.75));vec3 L2=normalize(vec3(-0.5,0.4,0.3));
  float d=abs(dot(n,L1))*0.62+abs(dot(n,L2))*0.18+0.32; vc = lit>0.5? c*min(d,1.08) : c;}`;
  const FS = `precision mediump float;varying vec3 vc;uniform float alpha;void main(){gl_FragColor=vec4(vc,alpha);}`;

  // ---- mat4 (column-major) ----
  const M4 = {
    mul(a, b) { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; },
    persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; },
    ortho(l, r, b, t, n, f) { const o = new Float32Array(16); o[0] = 2 / (r - l); o[5] = 2 / (t - b); o[10] = -2 / (f - n); o[12] = -(r + l) / (r - l); o[13] = -(t + b) / (t - b); o[14] = -(f + n) / (f - n); o[15] = 1; return o; },
    look(e, c, up) {
      const z = G.norm(G.sub(e, c)), x = G.norm(G.cross(up, z)), y = G.cross(z, x), o = new Float32Array(16);
      o[0] = x[0]; o[4] = x[1]; o[8] = x[2]; o[1] = y[0]; o[5] = y[1]; o[9] = y[2]; o[2] = z[0]; o[6] = z[1]; o[10] = z[2];
      o[12] = -G.dot(x, e); o[13] = -G.dot(y, e); o[14] = -G.dot(z, e); o[15] = 1; return o;
    },
  };

  class Builder {
    constructor() { this.p = []; this.n = []; this.c = []; this.l = []; this.lc = []; }
    tri(a, b, c, col) {
      const nn = G.norm(G.cross(G.sub(b, a), G.sub(c, a)));
      for (const v of [a, b, c]) { this.p.push(v[0], v[1], v[2]); this.n.push(nn[0], nn[1], nn[2]); this.c.push(col[0], col[1], col[2]); }
    }
    quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
    line(a, b, col) { this.l.push(a[0], a[1], a[2], b[0], b[1], b[2]); const k = col || [0.1, 0.12, 0.15]; this.lc.push(k[0], k[1], k[2], k[0], k[1], k[2]); }
    // extrude polygon (YZ) along X from x0..x1
    extrudeYZ(poly, x0, x1, col, dy = 0, dz = 0, lineCol) {
      const P = poly.map(q => [q[0] + dy, q[1] + dz]);
      const tris = G.triangulate(P);
      for (const t of tris) {
        this.tri([x0, t[0][0], t[0][1]], [x0, t[1][0], t[1][1]], [x0, t[2][0], t[2][1]], col);
        this.tri([x1, t[0][0], t[0][1]], [x1, t[1][0], t[1][1]], [x1, t[2][0], t[2][1]], col);
      }
      for (let i = 0; i < P.length; i++) {
        const a = P[i], b = P[(i + 1) % P.length];
        this.quad([x0, a[0], a[1]], [x1, a[0], a[1]], [x1, b[0], b[1]], [x0, b[0], b[1]], col);
        if (lineCol) { this.line([x0, a[0], a[1]], [x0, b[0], b[1]], lineCol); this.line([x1, a[0], a[1]], [x1, b[0], b[1]], lineCol); }
      }
    }
  }

  class View {
    constructor(canvas) {
      this.cv = canvas;
      const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true, alpha: false }) || canvas.getContext('experimental-webgl');
      this.gl = gl; this.ok = !!gl;
      if (!gl) return;
      const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
      const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
      this.pr = pr; this.loc = { p: gl.getAttribLocation(pr, 'p'), n: gl.getAttribLocation(pr, 'n'), c: gl.getAttribLocation(pr, 'c'), mvp: gl.getUniformLocation(pr, 'mvp'), lit: gl.getUniformLocation(pr, 'lit'), alpha: gl.getUniformLocation(pr, 'alpha') };
      this.bufs = {}; this.meshes = [];
      this.cam = { theta: -0.75, phi: 0.95, dist: 1000, target: [0, 0, 0], ortho: false, up: [0, 0, 1] };
      this.bg = [0.957, 0.949, 0.929];
      this.onChange = null;
      this._controls();
    }
    set(meshesSpec) { // [{builder, alpha}]
      const gl = this.gl; if (!gl) return;
      for (const m of this.meshes) for (const k in m.b) gl.deleteBuffer(m.b[k]);
      this.meshes = meshesSpec.map(s => {
        const B = s.builder, mk = arr => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW); return b; };
        const zero = new Array(B.l.length).fill(0);
        return { alpha: s.alpha == null ? 1 : s.alpha, nt: B.p.length / 3, nl: B.l.length / 3, b: { p: mk(B.p), n: mk(B.n), c: mk(B.c), lp: mk(B.l), ln: mk(zero), lc: mk(B.lc) } };
      });
    }
    fit(bbox, keepAngles) { // bbox [x0,y0,z0,x1,y1,z1]
      const c = [(bbox[0] + bbox[3]) / 2, (bbox[1] + bbox[4]) / 2, (bbox[2] + bbox[5]) / 2];
      const r = Math.max(10, Math.hypot(bbox[3] - bbox[0], bbox[4] - bbox[1], bbox[5] - bbox[2]) / 2);
      this.cam.target = c; this.cam.radius = r; this.cam.bb = bbox; this.cam.zoom = 1;
      this.cam.dist = r / Math.sin(0.4) * 1.05;
    }
    setView(name) {
      const c = this.cam;
      const V = { iso: [-0.75, 0.95, false], front: [-Math.PI / 2, Math.PI / 2, true], top: [-Math.PI / 2, 0.0001, true], side: [0, Math.PI / 2, true], left: [Math.PI, Math.PI / 2, true], machine: [-Math.PI / 2 - 0.85, 1.22, false], end: [0, Math.PI / 2, true] };
      const v = V[name] || V.iso; c.theta = v[0]; c.phi = v[1]; c.ortho = v[2];
      if (c.radius) { c.dist = c.radius / Math.sin(0.4) * 1.05; c.zoom = 1; }
    }
    eye() { const c = this.cam; return [c.target[0] + c.dist * Math.sin(c.phi) * Math.cos(c.theta), c.target[1] + c.dist * Math.sin(c.phi) * Math.sin(c.theta), c.target[2] + c.dist * Math.cos(c.phi)]; }
    matrix(w, h) {
      const c = this.cam, e = this.eye();
      const up = c.phi < 0.01 ? [-Math.cos(c.theta), -Math.sin(c.theta), 0] : [0, 0, 1];
      const view = M4.look(e, c.target, up);
      const asp = w / h, far = c.dist + (c.radius || 1000) * 6;
      if (c.ortho) {
        let ew = c.radius || 100, eh = ew;
        if (c.bb) { // exact extents of bbox seen from this direction
          const z = G.norm(G.sub(e, c.target)), x = G.norm(G.cross(up, z)), y = G.cross(z, x), b = c.bb;
          let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
          for (let i = 0; i < 8; i++) { const p = [b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]], px = G.dot(p, x), py = G.dot(p, y); x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py); }
          ew = Math.max(x1 - x0, 1) / 2; eh = Math.max(y1 - y0, 1) / 2;
        }
        c.oscale = Math.max(ew / Math.max(asp, 1), eh / Math.max(1 / asp, 1)) * (c.margin || 1.12) * (c.zoom || 1);
      }
      const proj = c.ortho ? M4.ortho(-c.oscale * Math.max(asp, 1), c.oscale * Math.max(asp, 1), -c.oscale * Math.max(1 / asp, 1), c.oscale * Math.max(1 / asp, 1), 0.1, far * 2)
        : M4.persp(0.8, asp, Math.max(1, c.dist / 200), far * 2);
      return M4.mul(proj, view);
    }
    resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2), r = this.cv.getBoundingClientRect();
      const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
      if (this.cv.width !== w || this.cv.height !== h) { this.cv.width = w; this.cv.height = h; }
      this.cssW = r.width; this.cssH = r.height;
    }
    render() {
      const gl = this.gl; if (!gl) return;
      this.resize();
      const w = this.cv.width, h = this.cv.height;
      gl.viewport(0, 0, w, h);
      gl.clearColor(this.bg[0], this.bg[1], this.bg[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST); gl.useProgram(this.pr);
      this.mvp = this.matrix(w, h);
      gl.uniformMatrix4fv(this.loc.mvp, false, this.mvp);
      const L = this.loc;
      const bind = (b, loc) => { if (loc < 0) return; gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0); };
      const draw = (pass) => {
        for (const m of this.meshes) {
          const transparent = m.alpha < 1;
          if ((pass === 'opaque') === transparent) continue;
          if (transparent) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); } else { gl.disable(gl.BLEND); gl.depthMask(true); }
          gl.uniform1f(L.alpha, m.alpha);
          gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
          gl.uniform1f(L.lit, 1);
          bind(m.b.p, L.p); bind(m.b.n, L.n); bind(m.b.c, L.c);
          if (m.nt) gl.drawArrays(gl.TRIANGLES, 0, m.nt);
          gl.disable(gl.POLYGON_OFFSET_FILL);
          if (m.nl) { gl.uniform1f(L.lit, 0); bind(m.b.lp, L.p); bind(m.b.ln, L.n); bind(m.b.lc, L.c); gl.drawArrays(gl.LINES, 0, m.nl); }
        }
        gl.depthMask(true);
      };
      draw('opaque'); draw('transparent');
    }
    // world -> css pixel
    project(p) {
      const m = this.mvp; if (!m) return [0, 0, 0];
      const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      return [(x / w * 0.5 + 0.5) * this.cssW, (1 - (y / w * 0.5 + 0.5)) * this.cssH, w];
    }
    _controls() {
      const el = this.cv, pts = new Map();
      let last = null, lastTap = 0;
      const changed = () => { this.onChange && this.onChange(); };
      el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = null; });
      el.addEventListener('pointermove', e => {
        if (!pts.has(e.pointerId)) return;
        const prev = pts.get(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]);
        const c = this.cam;
        if (pts.size === 1) {
          const dx = e.clientX - prev[0], dy = e.clientY - prev[1];
          c.theta -= dx * 0.008; c.phi = G.clamp(c.phi - dy * 0.008, 0.0001, Math.PI - 0.0001);
          if (Math.abs(dx) + Math.abs(dy) > 1 && c.ortho && !this.lockOrtho) c.ortho = false;
          changed();
        } else if (pts.size === 2) {
          const [a, b] = Array.from(pts.values());
          const d = Math.hypot(a[0] - b[0], a[1] - b[1]), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          if (last) {
            const s = last.d / d; c.dist *= s; c.zoom = (c.zoom || 1) * s;
            const k = (c.ortho ? c.oscale * 2 : c.dist * 0.8) / (this.cssH || 400);
            this._pan((mid[0] - last.mid[0]) * k, (mid[1] - last.mid[1]) * k);
          }
          last = { d, mid }; changed();
        }
      });
      const up = e => {
        pts.delete(e.pointerId); last = null;
        const now = Date.now(); if (now - lastTap < 300 && pts.size === 0) { this.onDouble && this.onDouble(); } lastTap = now;
      };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      el.addEventListener('wheel', e => { e.preventDefault(); const s = Math.exp(e.deltaY * 0.001); this.cam.dist *= s; this.cam.zoom = (this.cam.zoom || 1) * s; changed(); }, { passive: false });
    }
    _pan(dx, dy) {
      const c = this.cam, e = this.eye();
      const z = G.norm(G.sub(e, c.target)), x = G.norm(G.cross(c.phi < 0.01 ? [-Math.cos(c.theta), -Math.sin(c.theta), 0] : [0, 0, 1], z)), y = G.cross(z, x);
      c.target = G.add(c.target, G.add(G.mul(x, -dx), G.mul(y, dy)));
    }
  }
  return { View, Builder, M4 };
})();
