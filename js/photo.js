// Photo / PDF of a drawing -> part, read by Claude through the Anthropic Messages API.
// Runs in the browser with the user's own API key (kept only in this browser's localStorage).
const Photo = (() => {
  const API = 'https://api.anthropic.com/v1/messages';
  const MODEL = 'claude-opus-5-5';
  const KEY = 'bend.apiKey';
  const SIDES = ['F', 'R', 'B', 'L'], CORNERS = ['FL', 'FR', 'BR', 'BL'];

  const num = { type: 'number' };
  const obj = (props, extra = {}) => ({ type: 'object', additionalProperties: false, required: Object.keys(props), properties: props, ...extra });
  const SCHEMA = obj({
    isPart: { type: 'boolean' },
    note: { type: 'string' },
    name: { type: 'string' },
    material: { type: 'string', enum: ['steel', 'galv', 'stainless', 'aluminum', 'unknown'] },
    t: num,
    dimMode: { type: 'string', enum: ['out', 'in'] },
    x: num, y: num,
    edges: { type: 'array', items: obj({ edge: { type: 'string', enum: SIDES.concat(CORNERS) }, flanges: { type: 'array', items: obj({ len: num, angle: num, dir: { type: 'string', enum: ['up', 'down'] }, hem: { type: 'boolean' } }) } }) },
    corners: { type: 'array', items: obj({ corner: { type: 'string', enum: CORNERS }, type: { type: 'string', enum: ['chamfer', 'round'] }, a: num, b: num }) },
    holes: { type: 'array', items: obj({ shape: { type: 'string', enum: ['round', 'rect'] }, x: num, y: num, d: num, w: num, h: num }) },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  });

  const SYSTEM = `You read technical drawings of sheet-metal parts (photos, scans or PDFs) for a press-brake bending app, and describe the part as JSON.

The app's part model:
- A flat rectangular base of x by y mm, seen from above. x runs left to right, y runs front to back.
- Edges of the base: F (front, along x at y=0), B (back), L (left, along y at x=0), R (right).
- Each edge carries a list of flanges, from the base outwards (flange 1 is bent on the base edge, flange 2 on the far edge of flange 1, and so on).
- A flange: len = its length in mm, angle = included angle between this flange and the face before it in degrees (90 = square bend, 135 = opened 45 deg, 45 = closed tighter), dir = "up" or "down" relative to the base top face, hem = true for a flattened hem (then angle is ignored).
- dimMode: "out" if flange lengths are dimensioned to the outside of the material (most common), "in" if to the inside.
- Corners of the base: FL, FR, BR, BL. A corner may be cut: chamfer with a = cut length along x and b = cut length along y, or round with radius a (b = a).
- An angled edge: when a corner is chamfered and that chamfer edge itself carries a flange, list it under edges with edge = the corner name (FL, FR, BR, BL).
- Holes are only on the base: x from the left edge, y from the front edge, to the hole centre. Round holes use d; rectangular holes use w (along x) and h (along y). Unused size fields are 0.

Rules:
- Take numbers only from dimensions written on the drawing. Do not guess sizes from the picture scale. If the drawing gives total outside sizes, subtract nothing: the app handles outside dimensions with dimMode "out".
- Choose the view so the largest flat face is the base. Pick the front edge so the drawing's front view looks at F if one is marked; otherwise any consistent choice is fine.
- Unknown thickness: t = 0. Unknown material: "unknown". Leave out what is not shown: empty arrays.
- If the image is not a sheet-metal part drawing, or it is too unclear to read, set isPart false and explain in note.
- note: one or two short sentences about anything you were unsure of or simplified (for example a non-rectangular base, bends not on the base edges, missing dimensions). Empty if nothing.
- confidence: how sure you are that the numbers are right.`;

  // ---- request ----
  function contentBlock(file) {
    if (file.type === 'application/pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: file.data } };
    return { type: 'image', source: { type: 'base64', media_type: file.type, data: file.data } };
  }
  function buildRequest(file, hint = '') {
    return {
      model: MODEL,
      max_tokens: 16000,
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: [contentBlock(file), { type: 'text', text: 'Describe this part as JSON.' + (hint ? '\nNotes from the operator: ' + hint : '') }] }],
    };
  }
  function headers(key) {
    return {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2026-10-21',
      'anthropic-beta': 'server-side-fallback-2026-07-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
  }
  // returns { json } or { error: i18n code, msg }
  async function ask(key, file, hint, fetchImpl = fetch) {
    let res, body;
    try { res = await fetchImpl(API, { method: 'POST', headers: headers(key), body: JSON.stringify(buildRequest(file, hint)) }); }
    catch (e) { return { error: 'phNet', msg: String(e && e.message || e) }; }
    try { body = await res.json(); } catch (e) { body = null; }
    if (!res.ok) {
      const msg = (body && body.error && body.error.message) || ('HTTP ' + res.status);
      const code = res.status === 401 || res.status === 403 ? 'phKey' : res.status === 429 ? 'phRate' : res.status === 529 || res.status >= 500 ? 'phBusy' : res.status === 413 ? 'phBig' : 'phApi';
      return { error: code, msg };
    }
    if (!body) return { error: 'phApi', msg: 'empty response' };
    if (body.stop_reason === 'refusal') return { error: 'phRefused', msg: (body.stop_details && body.stop_details.explanation) || '' };
    if (body.stop_reason === 'max_tokens') return { error: 'phCut', msg: '' };
    const text = (body.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
    try { return { json: JSON.parse(text), usage: body.usage || null }; }
    catch (e) { return { error: 'phApi', msg: 'bad JSON' }; }
  }

  // ---- answer -> part ----
  const pos = v => (typeof v === 'number' && isFinite(v) && v > 0) ? v : 0;
  const r2 = v => Math.round(v * 100) / 100;
  function toPart(j, base = {}) {
    if (!j || typeof j !== 'object') return { error: 'phApi' };
    if (!j.isPart) return { error: 'phNotPart', note: j.note || '' };
    const warns = [];
    const p = Model.newPart();
    const t = pos(j.t) && j.t <= 6 ? r2(j.t) : (base.t || p.t);
    if (!pos(j.t)) warns.push('phNoT');
    const mat = j.material && j.material !== 'unknown' ? j.material : (base.material || p.material);
    Object.assign(p, { name: String(j.name || '').slice(0, 60), material: mat, t, film: base.film || p.film, dimMode: j.dimMode === 'in' ? 'in' : 'out' });
    if (!(pos(j.x) && pos(j.y))) return { error: 'phNoSize', note: j.note || '' };
    p.x = r2(j.x); p.y = r2(j.y);
    for (const E of SIDES) p.edges[E] = { fl: [], ext0: 0, ext1: 0 };
    // corners first: angled-edge flanges need a chamfer
    const corners = {};
    for (const c of j.corners || []) {
      if (!CORNERS.includes(c.corner) || !pos(c.a)) continue;
      const o = { type: c.type === 'round' ? 'round' : 'chamfer', size: r2(c.a) };
      if (o.type === 'chamfer' && pos(c.b) && Math.abs(c.b - c.a) > 0.01) o.size2 = r2(c.b);
      corners[c.corner] = o;
    }
    if (Object.keys(corners).length) p.corners = corners;
    for (const e of j.edges || []) {
      const k = e.edge;
      if (!SIDES.includes(k) && !CORNERS.includes(k)) continue;
      const fl = (e.flanges || []).filter(f => pos(f.len)).map(f => {
        const o = Model.newFlange(r2(f.len));
        o.dir = f.dir === 'down' ? 'down' : 'up';
        if (f.hem) { o.type = 'hem'; o.angle = 0; }
        else { const a = +f.angle; o.angle = a > 0 && a < 180 ? r2(a) : 90; }
        return o;
      });
      if (!fl.length) continue;
      if (CORNERS.includes(k)) {
        if (!corners[k] || corners[k].type !== 'chamfer') { warns.push('phAngNoCham'); continue; }
        p.edges[k] = { fl, ext0: 0, ext1: 0 };
      } else p.edges[k] = { fl, ext0: 0, ext1: 0 };
    }
    const holes = [];
    for (const h of j.holes || []) {
      if (!(pos(h.x) || h.x === 0) || !(pos(h.y) || h.y === 0)) continue;
      if (h.shape === 'rect') { if (pos(h.w) && pos(h.h)) holes.push({ face: 'base', shape: 'rect', x: r2(h.x), y: r2(h.y), w: r2(h.w), h: r2(h.h) }); }
      else if (pos(h.d)) holes.push({ face: 'base', shape: 'round', x: r2(h.x), y: r2(h.y), d: r2(h.d) });
    }
    if (holes.length) p.holes = holes;
    if (j.confidence === 'low') warns.push('phLow');
    const nfl = Object.values(p.edges).reduce((s, e) => s + e.fl.length, 0);
    if (!nfl) warns.push('phNoFl');
    return { part: p, warns, note: String(j.note || ''), confidence: j.confidence || 'medium' };
  }

  // ---- files (browser only) ----
  const getKey = () => { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
  const setKey = k => { try { if (k) localStorage.setItem(KEY, k); else localStorage.removeItem(KEY); } catch (e) { } };
  const b64 = buf => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  // images are scaled to 2000 px on the long side and sent as JPEG; PDFs as they are
  async function readFile(file) {
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      if (file.size > 30 * 1024 * 1024) throw new Error('phBig');
      return { type: 'application/pdf', data: b64(await file.arrayBuffer()), name: file.name };
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('phImg')); i.src = url; });
      const s = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.naturalWidth * s); cv.height = Math.round(img.naturalHeight * s);
      const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
      const data = cv.toDataURL('image/jpeg', 0.9).split(',')[1];
      return { type: 'image/jpeg', data, name: file.name, preview: cv.toDataURL('image/jpeg', 0.6) };
    } finally { URL.revokeObjectURL(url); }
  }

  return { SCHEMA, MODEL, buildRequest, headers, ask, toPart, getKey, setKey, readFile };
})();
