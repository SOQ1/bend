/* UI controller: hand input -> check (3 views + dims) -> simulate (sequence animation) */
'use strict';
(() => {
  const PAL = Views.PAL;
  // size an overlay canvas to its box; resizing reallocates the bitmap, so only do it when the size changed
  function fitOverlay(ov, r, dpr) {
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr), ctx = ov.getContext('2d');
    if (ov.width !== w || ov.height !== h) { ov.width = w; ov.height = h; }
    else { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, w, h); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }
  const $ = s => document.querySelector(s), $$ = s => Array.from(document.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = v => (v === '' || v == null || Number.isNaN(v)) ? '' : String(Math.round(v * 1000) / 1000);
  const f1 = v => (Math.round(v * 10) / 10).toFixed(1).replace(/\.0$/, '');
  const S = { part: null, D: null, plan: null, planKey: '', screen: 'part', open: {}, checkView: 'iso', simView: 'machine', step: 0, prog: 0, playing: false, speed: 1, matched: false, lastBox: null };

  // ---------------- templates ----------------
  const fl = (len, angle = 90, dir = 'up', type = 'std', extra = {}) => Object.assign(Model.newFlange(len), { angle, dir, type }, extra);
  const TPL = {
    L: { x: 50, y: 1000, e: { R: [fl(40)] }, icon: 'M4 4 L4 18 L24 18' },
    U: { x: 100, y: 1000, e: { L: [fl(50)], R: [fl(50)] }, icon: 'M4 4 L4 18 L24 18 L24 4' },
    Z: { x: 60, y: 1000, e: { L: [fl(40)], R: [fl(40, 90, 'down')] }, icon: 'M2 4 L8 4 L8 18 L20 18 L20 4 L26 4' },
    Hat: { x: 80, y: 1000, e: { L: [fl(40), fl(25, 90, 'down')], R: [fl(40), fl(25, 90, 'down')] }, icon: 'M2 18 L8 18 L8 4 L20 4 L20 18 L26 18' },
    C: { x: 100, y: 1000, e: { L: [fl(50), fl(15)], R: [fl(50), fl(15)] }, icon: 'M9 4 L4 4 L4 18 L24 18 L24 4 L19 4' },
    Tray: { x: 400, y: 300, e: { F: [fl(30)], R: [fl(30)], B: [fl(30)], L: [fl(30)] }, icon: 'M3 6 L3 18 L25 18 L25 6 M7 3 L7 14 L21 14 L21 3' },
    Box: { x: 400, y: 300, e: { F: [fl(40), fl(12)], R: [fl(40), fl(12)], B: [fl(40), fl(12)], L: [fl(40), fl(12)] }, icon: 'M7 6 L3 6 L3 18 L25 18 L25 6 L21 6' },
    Hem: { x: 60, y: 2000, e: { L: [fl(30), fl(10, 0, 'up', 'hem')], R: [fl(12, 0, 'up', 'hem')] }, icon: 'M8 7 L4 7 L4 4 L4 18 L24 18 L24 14' },
  };
  function fromTpl(k) {
    const t = TPL[k], p = Model.newPart();
    p.x = t.x; p.y = t.y; p.material = S.part ? S.part.material : 'galv'; p.t = S.part ? S.part.t : 0.9; p.film = S.part ? S.part.film : 'top';
    for (const E of Model.EDGES) p.edges[E] = { fl: JSON.parse(JSON.stringify(t.e[E] || [])), ext0: 0, ext1: 0 };
    return p;
  }

  // ---------------- persistence ----------------
  function loadPart() {
    const h = location.hash.match(/p=([^&]+)/);
    if (h) { try { const p = JSON.parse(decodeURIComponent(escape(atob(h[1])))); history.replaceState(null, '', location.pathname); return p; } catch (e) { } }
    try { const p = JSON.parse(localStorage.getItem('bend.part') || 'null'); if (p && p.edges) return p; } catch (e) { }
    return fromTpl('U');
  }
  // save the open part; a full phone storage must not break editing (warn once, keep working)
  let saveTm = 0, saveWarned = false;
  function saveNow() {
    clearTimeout(saveTm); saveTm = 0;
    try { localStorage.setItem('bend.part', JSON.stringify(S.part)); saveWarned = false; }
    catch (e) { if (!saveWarned) { saveWarned = true; toast(T('storeFull')); } }
  }
  const savePart = () => saveNow();
  // where the operator is (screen, step, view): kept for this tab only, so a reload or a phone
  // killing the tab in the background brings them back to the same step of the same part
  const viewKey = () => { const j = JSON.stringify(S.part, (k, v) => k === 'photo' ? undefined : v); let h = 5381; for (let i = 0; i < j.length; i++) h = (h * 33 + j.charCodeAt(i)) | 0; return j.length + ':' + h; };
  function saveView() {
    try { sessionStorage.setItem('bend.view', JSON.stringify({ k: viewKey(), scr: S.screen, step: S.step, simView: S.op ? S.prevView : S.simView, op: !!S.op })); } catch (e) { }
  }
  async function restoreView(fromLink) {
    let v = null; try { v = JSON.parse(sessionStorage.getItem('bend.view') || 'null'); } catch (e) { }
    if (fromLink || !v || v.scr === 'part' || v.k !== viewKey() || !S.D || S.D.errors.length) return;
    S.matched = true;
    if (v.simView) S.simView = v.simView;
    await go(v.scr, true);
    $('#chkMatch').checked = true; $('#btnGenerate').disabled = false; updateNav();
    history.replaceState({ scr: S.screen }, '', '#' + S.screen);
    if (S.screen === 'sim' && S.plan && S.plan.steps.length) {
      S.step = Math.min(Math.max(0, v.step | 0), S.plan.steps.length - 1); S.prog = 0;
      renderStepCard(); drawSim();
      if (v.op) enterOp();
    }
  }
  const saveSoon = () => { clearTimeout(saveTm); saveTm = setTimeout(saveNow, 300); }; // typing: one write per pause
  addEventListener('pagehide', () => { if (saveTm) saveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveTm) saveNow(); });
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 1800); }

  // ---------------- derive ----------------
  function derive() {
    const p = S.part;
    if (!(+p.t > 0 && +p.t <= 12)) { S.D = null; return; }
    // a model bug must never lock the app (the part is saved before this runs, so a throw would repeat on every start)
    try { S.D = Model.derive(p); } catch (e) { console.error(e); S.D = null; }
  }
  const finalAng = D => Object.fromEntries(D.bends.map(b => [b.id, b.theta]));
  const errText = e => T('e_' + e.code, { v: e.v && T('c_' + e.v) !== 'c_' + e.v ? T('c_' + e.v) : e.v });
  function warnText(w) {
    const D = S.D;
    if (w.bend) { const b = D && D.bends.find(x => x.id === w.bend); return `${b ? T('e' + b.edge) + ' ' + (b.fi + 1) : w.bend}: ${T('w_' + w.code)}`; }
    if (w.hole) return `${T('hole')} ${w.hole}: ${T('w_' + w.code, Object.assign({}, w, { e: w.e ? T('e' + w.e) : '' }))}`;
    return T('w_' + w.code, Object.assign({}, w, { v: w.v && T('c_' + w.v) !== 'c_' + w.v ? T('c_' + w.v) : w.v }));
  }
  const partKey = () => JSON.stringify(S.part) + JSON.stringify(Tools.lib) + JSON.stringify(Tools.cal.filter(c => c.K != null));

  // ================= PART SCREEN =================
  function renderStatic() {
    document.documentElement.lang = LANG === 'mn' ? 'mn' : 'en';
    $$('[data-t]').forEach(el => { el.textContent = T(el.dataset.t); });
    $('#appTitle').textContent = T('app');
    document.title = T('app');
    $$('[data-ta]').forEach(el => { el.setAttribute('aria-label', T(el.dataset.ta)); });
    $('#btnLang').textContent = LANG === 'mn' ? 'MN' : 'EN';
    $('#tplChips').innerHTML = Object.keys(TPL).map(k => `<button class="chip tpl" data-act="tpl:${k}"><svg viewBox="0 0 28 22"><path d="${TPL[k].icon}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/></svg>${esc(T('tpl' + k))}</button>`).join('');
  }
  const segBtns = (act, cur, list) => list.map(([v, label]) => `<button class="${cur === v ? 'on' : ''}" data-act="${act}:${v}" data-v="${v}">${label}</button>`).join('');
  const numIn = (bind, val, cls = '', ph = '') => `<input class="num ${cls}" type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off" data-bind="${bind}" value="${esc(fmt(val))}" placeholder="${ph}">`;

  function renderMat() {
    const p = S.part;
    const TH = [0.88, 0.9, 0.95, 1, 1.2, 1.5, 2, 3];
    $('#matCard').innerHTML = `
      <div class="lbl">${T('material')}</div>
      <div class="seg">${segBtns('mat', p.material, [['galv', T('galv')], ['steel', T('steel')], ['stainless', T('stainless')], ['aluminum', T('aluminum')]])}</div>
      <div class="lbl" style="margin-top:12px">${T('thickness')}</div>
      <div class="row" style="grid-template-columns: 110px 1fr; align-items:center">
        ${numIn('t', p.t, 'small')}
        <div class="chips scroll">${TH.map(v => `<button class="chip ${+p.t === v ? 'on' : ''}" data-act="thick:${v}">${v}</button>`).join('')}</div>
      </div>
      <div class="row" style="margin-top:12px">
        <div><div class="lbl">${T('film')}</div><div class="seg">${segBtns('film', p.film, [['top', T('top')], ['bottom', T('bottom')], ['none', T('none')]])}</div></div>
        <div><div class="lbl">${T('dims')}</div><div class="seg">${segBtns('dim', p.dimMode, [['out', T('outside')], ['in', T('inside')]])}</div></div>
      </div>`;
  }
  function renderBase() {
    const p = S.part;
    $('#baseCard').innerHTML = `
      <div class="lbl">${T('base')}</div>
      <div class="row">
        <label class="field"><span>${T('baseX')}</span>${numIn('x', p.x)}</label>
        <label class="field"><span>${T('baseY')}</span>${numIn('y', p.y)}</label>
      </div>
      <div id="topSvg"></div>`;
    renderTopSvg();
  }
  function flSummary(f) {
    const arrow = f.dir === 'down' ? '↓' : '↑';
    if (f.type === 'hem') { const hs = Model.hemStyle(f); return `${fmt(f.len) || '?'}${arrow}HEM${hs === 'closed' ? '' : ' ' + T('hs_' + hs)}`; }
    if (f.type === 'joggle') return `${fmt(f.len) || '?'}${arrow}JOG ${fmt(f.jh) || '?'}`;
    return `${fmt(f.len) || '?'}${arrow}${fmt(f.angle)}°${f.type === 'radius' ? ' R' + f.radius : ''}`;
  }
  function renderTopSvg() {
    const p = S.part, el = $('#topSvg'); if (!el) return;
    const X = Math.max(+p.x || 1, 1), Y = Math.max(+p.y || 1, 1);
    let ar = G.clamp(X / Y, 0.62, 2.4);
    const maxW = 170, maxH = 120;
    let w = maxW, h = w / ar; if (h > maxH) { h = maxH; w = h * ar; }
    const W = 340, H = 250, cx = W / 2, cy = H / 2 + 4;
    const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
    const ed = E => p.edges[E].fl || [];
    const strips = [];
    const pos = { F: [x0, y1, x1, y1, 0, 1], B: [x0, y0, x1, y0, 0, -1], L: [x0, y0, x0, y1, -1, 0], R: [x1, y0, x1, y1, 1, 0] };
    for (const E of Model.EDGES) {
      const [ax, ay, bx, by, nx, ny] = pos[E], n = ed(E).length;
      for (let i = 0; i < n; i++) {
        const o0 = 3 + i * 9, o1 = o0 + 7, f = ed(E)[i];
        const col = f.dir === 'down' ? PAL.redT : PAL.blueT;
        strips.push(`<polygon points="${ax + nx * o0},${ay + ny * o0} ${bx + nx * o0},${by + ny * o0} ${bx + nx * o1},${by + ny * o1} ${ax + nx * o1},${ay + ny * o1}" fill="${col}" stroke="${PAL.ink}" stroke-width="0.6"/>`);
      }
      const err = S.D && S.D.errors.some(e => e.edge === E);
      const mx = (ax + bx) / 2 + nx * (n * 9 + 16), my = (ay + by) / 2 + ny * (n * 9 + 16);
      const lab = n ? ed(E).map(flSummary).join(' · ') : '+';
      const anchor = nx > 0 ? 'start' : nx < 0 ? 'end' : 'middle';
      const lx = nx ? (nx > 0 ? x1 + n * 9 + 8 : x0 - n * 9 - 8) : mx;
      strips.push(`<g class="edge-hit" data-act="edge:${E}">
        <line x1="${ax}" y1="${ay}" x2="${bx}" y2="${by}" stroke="${err ? PAL.red : S.open[E] ? PAL.red2 : PAL.ink2}" stroke-width="${S.open[E] ? 4 : 2.5}"/>
        <line x1="${ax + nx * 14}" y1="${ay + ny * 14}" x2="${bx + nx * 14}" y2="${by + ny * 14}" stroke="transparent" stroke-width="34"/>
        <text x="${lx}" y="${nx ? (ay + by) / 2 + 4 : my + 4}" text-anchor="${anchor}" font-size="${n > 2 ? 10 : 12}" font-weight="700" fill="${err ? PAL.red : n ? PAL.ink : PAL.blue}">${esc(T('e' + E))}${n ? '' : ' +'}</text>
        ${n ? `<text x="${lx}" y="${nx ? (ay + by) / 2 + 17 : my + 16}" text-anchor="${anchor}" font-size="10" fill="${PAL.ink2}">${esc(lab.length > 26 ? lab.slice(0, 25) + '…' : lab)}</text>` : ''}
      </g>`);
    }
    // cut corners (scaled) and flanges on the angled edges
    const co = p.corners || {}, sxk = w / X, syk = h / Y;
    const cut = k => { const c = co[k]; if (!c || !c.type || c.type === 'none' || !(+c.size > 0)) return null; const a = +c.size, b = c.type === 'chamfer' && +c.size2 > 0 ? +c.size2 : a; return { ax: Math.min(a * sxk, w / 2 - 2), by: Math.min(b * syk, h / 2 - 2) }; };
    const SV = { FL: [x0, y1, 1, -1], FR: [x1, y1, -1, -1], BR: [x1, y0, -1, 1], BL: [x0, y0, 1, 1] };
    const poly = [];
    for (const k of ['FL', 'FR', 'BR', 'BL']) {
      const [vx, vy, dx, dy] = SV[k], c = cut(k), horizFirst = k === 'FR' || k === 'BL';
      if (!c) { poly.push(`${vx},${vy}`); continue; }
      const P1 = horizFirst ? [vx + dx * c.ax, vy] : [vx, vy + dy * c.by], P2 = horizFirst ? [vx, vy + dy * c.by] : [vx + dx * c.ax, vy];
      poly.push(`${P1[0]},${P1[1]}`, `${P2[0]},${P2[1]}`);
      if (co[k].type === 'chamfer') {
        const fls = (p.edges[k] && p.edges[k].fl) || [], n = fls.length, L = Math.hypot(P2[0] - P1[0], P2[1] - P1[1]) || 1;
        let nx = (P2[1] - P1[1]) / L, ny = -(P2[0] - P1[0]) / L; if (nx * (vx - cx) + ny * (vy - cy) < 0) { nx = -nx; ny = -ny; }
        for (let i = 0; i < n; i++) {
          const o0 = 3 + i * 9, o1 = o0 + 7, col = fls[i].dir === 'down' ? PAL.redT : PAL.blueT;
          strips.push(`<polygon points="${P1[0] + nx * o0},${P1[1] + ny * o0} ${P2[0] + nx * o0},${P2[1] + ny * o0} ${P2[0] + nx * o1},${P2[1] + ny * o1} ${P1[0] + nx * o1},${P1[1] + ny * o1}" fill="${col}" stroke="${PAL.ink}" stroke-width="0.6"/>`);
        }
        const mx = (P1[0] + P2[0]) / 2 + nx * (n * 9 + 12), my = (P1[1] + P2[1]) / 2 + ny * (n * 9 + 12), err = S.D && S.D.errors.some(e => e.edge === k);
        strips.push(`<g class="edge-hit" data-act="edge:${k}"><line x1="${P1[0]}" y1="${P1[1]}" x2="${P2[0]}" y2="${P2[1]}" stroke="${err ? PAL.red : S.open[k] ? PAL.red2 : PAL.ink2}" stroke-width="${S.open[k] ? 4 : 2.5}"/>
          <line x1="${P1[0] + nx * 12}" y1="${P1[1] + ny * 12}" x2="${P2[0] + nx * 12}" y2="${P2[1] + ny * 12}" stroke="transparent" stroke-width="28"/>
          <text x="${mx}" y="${my + 4}" text-anchor="${nx > 0.3 ? 'start' : nx < -0.3 ? 'end' : 'middle'}" font-size="10" font-weight="700" fill="${n ? PAL.ink : PAL.blue}">${n ? esc(fls.map(flSummary).join(' · ').slice(0, 18)) : '+'}</text></g>`);
      }
    }
    el.innerHTML = `<svg class="topview" viewBox="0 0 ${W} ${H}">
      <polygon points="${poly.join(' ')}" fill="${p.film === 'top' ? PAL.blueL : PAL.line}" stroke="${PAL.ink2}" stroke-width="1"/>
      <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="13" font-weight="800" fill="${PAL.ink}">${fmt(p.x) || '?'} × ${fmt(p.y) || '?'}</text>
      <text x="${cx}" y="${cy + 12}" text-anchor="middle" font-size="10" fill="${PAL.ink2}">${T('xy')}</text>
      ${strips.join('')}
    </svg>`;
  }
  // the 4 base edges plus the angled (chamfered) corner edges
  const edgeList = p => { const A = Model.angledKeys(p); A.forEach(k => { if (!p.edges[k]) p.edges[k] = { fl: [], ext0: 0, ext1: 0 }; }); return Model.EDGES.concat(A); };
  const EICO = { F: '⬇', B: '⬆', L: '⬅', R: '➡', FL: '↙', FR: '↘', BR: '↗', BL: '↖' };
  function renderEdges() {
    const p = S.part;
    const radOpts = Tools.punches().filter(x => x.kind === 'radius').map(x => x.tipR);
    $('#edgeCards').innerHTML = edgeList(p).map(E => {
      const ed = p.edges[E], fls = ed.fl || [], ang = Model.isAngled(E);
      const open = !!S.open[E];
      const body = fls.map((f, i) => {
        const b = `edges.${E}.fl.${i}`;
        const isHem = f.type === 'hem', isRad = f.type === 'radius', isJog = f.type === 'joggle', hs = Model.hemStyle(f);
        let fields;
        if (isJog) fields = `<div class="row">
            <label class="field"><span>${T('jogH')}</span>${numIn(b + '.jh', f.jh)}</label>
            <label class="field"><span>${T('jogAng')}</span>${numIn(b + '.jang', f.jang)}</label></div>
            <label class="field"><span>${T('jogLen')}</span>${numIn(b + '.len', f.len)}</label>
            <div class="chips scroll">${[30, 45, 60, 90].map(a => `<button class="chip ${+f.jang === a ? 'on' : ''}" data-act="jang:${E}:${i}:${a}">${a}°</button>`).join('')}</div>
            <div class="hint">${T('jogHint')}</div>`;
        else if (isHem) fields = `<div class="seg hs">${segBtns(`hem:${E}:${i}`, hs, ['closed', 'open', 'tear', 'roll'].map(k => [k, T('hs_' + k)]))}</div>
            <div class="row"><label class="field"><span>${T('hemLen')}</span>${numIn(b + '.len', f.len)}</label>
            ${hs === 'open' ? `<label class="field"><span>${T('gap')}</span>${numIn(b + '.gap', f.gap)}</label>` : ''}
            ${hs === 'tear' ? `<label class="field"><span>${T('bulb')}</span>${numIn(b + '.bulb', f.bulb)}</label>` : ''}
            ${hs === 'roll' ? `<label class="field"><span>${T('rollR')}</span>${numIn(b + '.roll', f.roll)}</label>` : ''}</div>
            ${hs === 'roll' ? `<label class="field"><span>${T('rollAng')}</span>${numIn(b + '.rollAng', f.rollAng)}</label>` : ''}
            <div class="hint">${T('hsHint_' + hs)}</div>`;
        else fields = `<div class="row">
            <label class="field"><span>${T('length')}</span>${numIn(b + '.len', f.len)}</label>
            <label class="field"><span>${T('angle')}</span>${numIn(b + '.angle', f.angle)}</label></div>
            <div class="chips scroll">${[90, 135, 120, 150, 45, 60].map(a => `<button class="chip ${+f.angle === a ? 'on' : ''}" data-act="ang:${E}:${i}:${a}">${a}°</button>`).join('')}</div>`;
        return `${i ? '<div class="chain-arrow">↓</div>' : ''}<div class="fl" data-e="${E}" data-i="${i}">
          <div class="fl-h"><b>${T('flange')} ${i + 1}</b><button class="del" data-act="del:${E}:${i}" aria-label="${T('del')}">🗑</button></div>
          <div class="seg type4">${segBtns(`type:${E}:${i}`, f.type, [['std', T('tStd')], ['hem', T('tHem')], ['radius', T('tRadius')], ['joggle', T('tJog')]])}</div>
          ${fields}
          ${isRad ? `<div class="seg">${segBtns(`rad:${E}:${i}`, +f.radius, radOpts.map(r => [r, 'R' + r]))}</div>` : ''}
          <div class="seg dir">${segBtns(`dir:${E}:${i}`, f.dir, [['up', '↑ ' + T('up')], ['down', '↓ ' + T('down')]])}</div>
          <div class="ferr" data-ferr="${E}:${i}"></div>
        </div>`;
      }).join('');
      return `<div class="edge ${open ? 'open' : ''} ${fls.length ? 'has' : ''}" data-edge="${E}">
        <button class="edge-h" data-act="edge:${E}"><span class="ico ${ang ? 'ang' : ''}">${EICO[E]}</span>
          <span class="tt"><b>${T('edge' + E)}</b><small data-sum="${E}">${fls.length ? esc(fls.map(flSummary).join('  →  ')) : T('noFlange')}</small></span><span class="car">▾</span></button>
        <div class="edge-b">
          ${body}
          <button class="btn ghost" data-act="add:${E}">${fls.length ? T('addNext') : T('addFlange')}</button>
          <div class="hint" style="margin-top:8px">${T('dirHint')}</div>
          ${ang ? `<div class="hint">${T('angHint', { L: S.D && S.D.chains[E] && S.D.chains[E].len ? f1(S.D.chains[E].len) : '?' })}</div>` : ''}
          ${fls.length && !ang ? `<details class="adv" ${(ed.tabs || []).length ? 'open' : ''}><summary>${T('tabs')}${(ed.tabs || []).length ? ' (' + ed.tabs.length + ')' : ''}</summary>
            ${(ed.tabs || []).map((tb, k) => `<div class="tab-row"><span class="no">${k + 1}</span>
              <label class="field"><span>${T('tabS')}</span>${numIn(`edges.${E}.tabs.${k}.s`, tb.s)}</label>
              <label class="field"><span>${T('tabW')}</span>${numIn(`edges.${E}.tabs.${k}.w`, tb.w)}</label>
              <button class="del" data-act="tabdel:${E}:${k}" aria-label="${T('del')}">🗑</button></div>`).join('')}
            <button class="btn ghost" data-act="tabadd:${E}">＋ ${T('tabAdd')}</button>
            <div class="hint">${T('tabHint', { from: T('from_' + E), L: S.D && S.D.chains[E] ? f1(S.D.chains[E].len) : '?' })}</div></details>` : ''}
          ${fls.length && !ang ? `<details class="adv"><summary>${T('ext')}</summary><div class="row">
            <label class="field"><span>${T('ext0')}</span>${numIn(`edges.${E}.ext0`, ed.ext0, 'small')}</label>
            <label class="field"><span>${T('ext1')}</span>${numIn(`edges.${E}.ext1`, ed.ext1, 'small')}</label></div><div class="hint">${T('extHint')}</div></details>` : ''}
        </div></div>`;
    }).join('');
  }
  function renderPartAll() { renderMat(); renderBase(); renderEdges(); renderCuts(); afterChange(); }
  // ---- holes, cutouts and corner cuts ----
  function faceList() {
    const out = [['base', T('faceBase')]];
    for (const E of edgeList(S.part)) (S.part.edges[E].fl || []).forEach((f, i) => out.push([E + ':' + i, `${T('e' + E)} ${i + 1}`]));
    return out;
  }
  function renderCuts() {
    const p = S.part, holes = p.holes || [], faces = faceList(), co = p.corners || {};
    const hRow = (h, k) => {
      const round = h.shape !== 'rect', fc = h.face || 'base', b = `holes.${k}`;
      const opts = faces.some(f => f[0] === fc) ? faces : faces.concat([[fc, '? ' + fc]]);
      return `<div class="hole"><div class="fl-h"><b>${T('hole')} ${k + 1}</b>
          <select class="txt" data-hface="${k}">${opts.map(([v, l]) => `<option value="${v}" ${v === fc ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <button class="del" data-act="hdel:${k}" aria-label="${T('del')}">🗑</button></div>
        <div class="seg">${segBtns(`hshape:${k}`, round ? 'round' : 'rect', [['round', '◯ ' + T('round')], ['rect', '▭ ' + T('rect')]])}</div>
        <div class="row3"><label class="field"><span>X</span>${numIn(b + '.x', h.x)}</label><label class="field"><span>Y</span>${numIn(b + '.y', h.y)}</label>
          ${round ? `<label class="field"><span>Ø</span>${numIn(b + '.d', h.d)}</label>` : `<label class="field"><span>${T('wid')}</span>${numIn(b + '.w', h.w)}</label><label class="field"><span>${T('hgt')}</span>${numIn(b + '.h', h.h)}</label>`}</div>
        <div class="hint">${fc === 'base' ? T('holeBaseHint') : T('holeFlHint', { from: T('from_' + fc.split(':')[0]) })}</div>
        <div class="ferr" data-herr="${k + 1}"></div></div>`;
    };
    $('#cutCard').innerHTML = `<div class="lbl">${T('cutTitle')}</div>
      ${holes.map(hRow).join('')}
      <button class="btn ghost" data-act="hadd">＋ ${T('holeAdd')}</button>
      <div class="lbl" style="margin-top:14px">${T('corners')}</div>
      ${Model.CORNERS.map(k => { const c = co[k] || {}, ty = c.type || 'none'; return `<div class="corner-row"><b>${T('c_' + k)}</b>
        <div class="seg">${segBtns(`corner:${k}`, ty, [['none', '—'], ['chamfer', '◸'], ['round', '◜']])}</div>
        ${ty === 'chamfer' ? `<span class="cut2">${numIn(`corners.${k}.size`, c.size, 'small', 'a')}<i>×</i>${numIn(`corners.${k}.size2`, c.size2, 'small', fmt(c.size) || 'b')}</span>` : ty !== 'none' ? numIn(`corners.${k}.size`, c.size, 'small') : '<span></span>'}</div>`; }).join('')}
      <div class="hint">${T('cornerHint')}</div>
      ${(() => { const rl = p.relief || { type: 'none' }, ty = rl.type || 'none';
        return `<div class="lbl" style="margin-top:14px">${T('relief')}</div>
        <div class="corner-row relief-row"><div class="seg">${segBtns('relief', ty, [['none', T('rl_none')], ['round', '◯ ' + T('round')], ['square', '▢ ' + T('rl_square')]])}</div>
        ${ty !== 'none' ? numIn('relief.size', +rl.size > 0 ? rl.size : '', 'small', T('auto')) : '<span></span>'}</div>
        <div class="hint">${T('reliefHint')} <b data-relief-info></b></div>`; })()}`;
  }

  function setPath(path, raw) {
    const ks = path.split('.'); let o = S.part;
    for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
    const s = String(raw).replace(',', '.').trim();
    const v = s === '' || s === '-' ? '' : parseFloat(s);
    o[ks[ks.length - 1]] = Number.isNaN(v) ? '' : v;
  }

  let pvView = null;
  // ---- undo / redo of part edits (snapshots, debounced so typing "120" is one step) ----
  const hist = { stack: [], i: -1, lock: false, tm: 0 };
  function snapNow() {
    clearTimeout(hist.tm); hist.tm = 0;
    const j = JSON.stringify(S.part, (k, v) => k === 'photo' ? undefined : v); // the photo never changes by editing: keep it out of 60 copies
    if (hist.stack[hist.i] === j) return;
    hist.stack = hist.stack.slice(0, hist.i + 1); hist.stack.push(j);
    if (hist.stack.length > 60) hist.stack.shift();
    hist.i = hist.stack.length - 1; updUndo();
  }
  function snap() { if (hist.lock) return; if (hist.i < 0) return snapNow(); clearTimeout(hist.tm); hist.tm = setTimeout(snapNow, 500); }
  function undoRedo(d) {
    if (hist.tm) snapNow();
    const n = hist.i + d; if (n < 0 || n >= hist.stack.length) return;
    hist.i = n; hist.lock = true;
    const photo = S.part.meta && S.part.meta.photo;
    S.part = JSON.parse(hist.stack[n]); S.matched = false; S.plan = null;
    if (photo && S.part.meta) S.part.meta.photo = photo;
    renderPartAll(); hist.lock = false; updUndo();
  }
  function updUndo() {
    const u = $('#btnUndo'), r = $('#btnRedo'); if (!u) return;
    u.disabled = hist.i <= 0; r.disabled = hist.i >= hist.stack.length - 1;
  }
  function afterChange() {
    snap();
    saveSoon(); derive();
    const D = S.D;
    // input error marks
    $$('#scr-part .num').forEach(el => el.classList.remove('err'));
    $$('#scr-part .ferr').forEach(el => el.textContent = '');
    let msgs = [];
    if (!D) { const el = $('[data-bind="t"]'); el && el.classList.add('err'); msgs.push(T('thickness')); }
    else {
      for (const e of D.errors) {
        if (e.edge === 'base') { ['x', 'y'].forEach(k => { const el = $(`[data-bind="${k}"]`); el && el.classList.add('err'); }); msgs.push(errText(e)); continue; }
        if (e.idx != null) {
          const el = $(`[data-bind="edges.${e.edge}.fl.${e.idx}.len"]`); el && el.classList.add('err');
          const fe = $(`[data-ferr="${e.edge}:${e.idx}"]`); if (fe) fe.textContent = errText(e);
          msgs.push(`${T('e' + e.edge)} ${e.idx + 1}: ${errText(e)}`);
        } else msgs.push(`${T('e' + e.edge)}: ${errText(e)}`);
      }
    }
    $$('#cutCard [data-herr]').forEach(el => { el.textContent = ''; });
    const ri = $('[data-relief-info]'); if (ri) ri.textContent = D && D.reliefs && D.reliefs.length ? T('reliefOn', { n: D.reliefs.length, v: f1(D.reliefs[0].s) }) : '';
    if (D) for (const w of D.warns) if (w.hole) { const el = $(`[data-herr="${w.hole}"]`); if (el) el.textContent = warnText(w); }
    const pe = $('#partErr'); pe.textContent = msgs.slice(0, 2).join(' · '); pe.classList.toggle('on', msgs.length > 0);
    $('#btnToCheck').disabled = msgs.length > 0;
    // summaries
    for (const E of edgeList(S.part)) {
      const sm = $(`[data-sum="${E}"]`), fls = S.part.edges[E].fl;
      if (sm) sm.textContent = fls.length ? fls.map(flSummary).join('  →  ') : T('noFlange');
    }
    updateNav();
    // drawings: at most once per frame, however fast the typing
    if (!drawRaf) drawRaf = requestAnimationFrame(() => { drawRaf = 0; renderTopSvg(); updatePreview(); });
  }
  let drawRaf = 0;
  function updatePreview() {
    if (!pvView) { pvView = new R3D.View($('#cvPreview')); pvView.onChange = () => pvView.render(); pvView.onDouble = () => { pvView.setView('iso'); pvView.fit(S.lastBox); pvView.render(); }; }
    if (!pvView.ok) return;
    const D = S.D;
    if (!D || D.errors.length) { $('#pvSize').textContent = '—'; pvView.render(); return; }
    const geo = Model.geometry(D, finalAng(D));
    const B = new R3D.Builder(); Views.buildPart(B, D, geo);
    pvView.set([{ builder: B }]);
    const bb = Views.bboxOf(geo);
    const sz = Math.hypot(bb[3] - bb[0], bb[4] - bb[1], bb[5] - bb[2]);
    if (!S.lastBox || Math.abs(sz - S.lastSz) / S.lastSz > 0.15) { pvView.fit(bb); S.lastSz = sz; }
    S.lastBox = bb;
    $('#pvSize').textContent = `${f1(bb[3] - bb[0])} × ${f1(bb[4] - bb[1])} × ${f1(bb[5] - bb[2])}`;
    pvView.render();
  }

  // part screen events
  function partEvents() {
    const scr = $('#scr-part');
    scr.addEventListener('input', e => {
      const el = e.target; if (!el.dataset.bind) return;
      setPath(el.dataset.bind, el.value);
      if (el.dataset.bind === 't') $$('#matCard .chips .chip').forEach(c => c.classList.toggle('on', c.textContent === String(S.part.t)));
      if (/^(holes|corners|relief)\./.test(el.dataset.bind) || /\.tabs\./.test(el.dataset.bind)) { afterChange(); return; }
      if (/\.angle$/.test(el.dataset.bind)) { const fe = el.closest('.fl'); fe && fe.querySelectorAll('[data-act^="ang:"]').forEach(c => c.classList.toggle('on', c.dataset.act.split(':')[3] === String(+el.value))); }
      afterChange();
    });
    scr.addEventListener('change', e => {
      const k = e.target.dataset.hface; if (k == null) return;
      S.part.holes[+k].face = e.target.value; renderCuts(); afterChange();
    });
    scr.addEventListener('focusin', e => { if (e.target.classList && e.target.classList.contains('num')) setTimeout(() => { try { e.target.select(); } catch (x) { } }, 30); });
    scr.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !e.target.classList.contains('num')) return;
      e.preventDefault();
      const all = $$('#scr-part .num').filter(x => x.offsetParent);
      const i = all.indexOf(e.target);
      if (all[i + 1]) all[i + 1].focus(); else e.target.blur();
    });
    scr.addEventListener('click', e => {
      const btn = e.target.closest('[data-act]'); if (!btn) return;
      const [act, ...a] = btn.dataset.act.split(':'), p = S.part;
      const F = (E, i) => p.edges[E].fl[+i];
      switch (act) {
        case 'tpl': S.part = fromTpl(a[0]); S.open = {}; Model.EDGES.forEach(E => { if (S.part.edges[E].fl.length) S.open[E] = false; }); S.lastBox = null; renderPartAll(); toast(T('tpl' + a[0])); return;
        case 'mat': p.material = a[0]; renderMat(); break;
        case 'thick': p.t = +a[0]; renderMat(); break;
        case 'film': p.film = a[0]; renderMat(); break;
        case 'dim': p.dimMode = a[0]; renderMat(); break;
        case 'edge': {
          const E = a[0];
          if (!p.edges[E].fl.length) { p.edges[E].fl.push(Model.newFlange(25)); S.open[E] = true; }
          else S.open[E] = !S.open[E];
          renderEdges();
          if (S.open[E]) { const card = $(`[data-edge="${E}"]`); setTimeout(() => card.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' }), 50); }
          break;
        }
        case 'add': {
          const E = a[0], fls = p.edges[E].fl;
          const prev = fls[fls.length - 1];
          fls.push(Model.newFlange(prev ? Math.max(10, Math.round((+prev.len || 20) / 2)) : 25));
          S.open[E] = true; renderEdges();
          setTimeout(() => { const ins = $$(`[data-bind="edges.${E}.fl.${fls.length - 1}.len"]`)[0]; ins && ins.focus(); }, 60);
          break;
        }
        case 'del': p.edges[a[0]].fl.splice(+a[1], 1); renderEdges(); break;
        case 'dir': F(a[0], a[1]).dir = a[2]; renderEdges(); break;
        case 'type': { const f = F(a[0], a[1]); f.type = a[2]; if (f.type === 'hem') { f.angle = 0; if (!(+f.len)) f.len = 10; } else if (!(+f.angle)) f.angle = 90;
          if (f.type === 'joggle') { f.jh = +f.jh || 3; f.jang = +f.jang || 45; f.len = Math.max(+f.len || 0, 20); } if (f.type === 'radius') { f.radius = f.radius || 20; f.angle = f.angle || 90; } renderEdges(); break; }
        case 'ang': F(a[0], a[1]).angle = +a[2]; renderEdges(); break;
        case 'jang': F(a[0], a[1]).jang = +a[2]; renderEdges(); break;
        case 'hem': { const f = F(a[0], a[1]); f.hem = a[2]; const t = +p.t || 1;
          if (a[2] === 'open' && !(+f.gap)) f.gap = Math.round(t * 10) / 10;
          if (a[2] === 'closed') f.gap = 0;
          if (a[2] === 'tear' && !(+f.bulb)) f.bulb = Math.round(2 * t * 10) / 10;
          if (a[2] === 'roll') { if (!(+f.roll)) f.roll = Math.max(3, Math.round(3 * t)); if (!(+f.rollAng)) f.rollAng = 270; }
          renderEdges(); break; }
        case 'tabadd': { const ed = p.edges[a[0]], L = S.D && S.D.chains[a[0]] ? S.D.chains[a[0]].len : 100; ed.tabs = ed.tabs || []; const last = ed.tabs[ed.tabs.length - 1];
          ed.tabs.push(last ? { s: Math.round(+last.s + 2 * (+last.w || 50)), w: +last.w || 50 } : { s: Math.round(L * 0.1), w: Math.round(L * 0.2) }); renderEdges(); break; }
        case 'tabdel': p.edges[a[0]].tabs.splice(+a[1], 1); if (!p.edges[a[0]].tabs.length) Reflect.deleteProperty(p.edges[a[0]], 'tabs'); renderEdges(); break;
        case 'hadd': { p.holes = p.holes || []; const last = p.holes[p.holes.length - 1];
          p.holes.push(last ? Object.assign({}, last, { x: Math.round((+last.x || 0) + 20) }) : { face: 'base', shape: 'round', x: Math.round((+p.x || 100) / 2), y: Math.round((+p.y || 100) / 2), d: 8 }); renderCuts(); break; }
        case 'hdel': p.holes.splice(+a[0], 1); renderCuts(); break;
        case 'hshape': { const h = p.holes[+a[0]]; h.shape = a[1]; if (a[1] === 'rect') { h.w = h.w || h.d || 10; h.h = h.h || h.d || 10; } else h.d = h.d || h.w || 8; renderCuts(); break; }
        case 'corner': { p.corners = p.corners || {}; const c = p.corners[a[0]] = p.corners[a[0]] || {}; c.type = a[1]; if (a[1] !== 'none' && !(+c.size)) c.size = 10;
          if (a[1] !== 'chamfer') Reflect.deleteProperty(c, 'size2'); renderCuts(); renderEdges(); break; }
        case 'relief': { p.relief = Object.assign(p.relief || { size: 0 }, { type: a[0] }); renderCuts(); break; }
        case 'rad': F(a[0], a[1]).radius = +a[2]; renderEdges(); break;
        default: return;
      }
      afterChange();
    });
    $('#btnToCheck').addEventListener('click', () => go('check'));
  }

  // ================= CHECK SCREEN =================
  let chkView = null, chkGeo = null, chkDims = null;
  function renderCheck() {
    const D = S.D; if (!D) return;
    bindAvail($('#availChk'), false);
    if (!chkView) {
      chkView = new R3D.View($('#cvCheck'));
      chkView.onChange = drawCheck;
      chkView.onDouble = () => { chkView.setView(S.checkView === 'iso' ? 'iso' : S.checkView); chkView.fit(Views.bboxOf(chkGeo)); drawCheck(); };
    }
    chkGeo = Model.geometry(D, finalAng(D));
    chkDims = Views.dimsFor(D, chkGeo);
    const B = new R3D.Builder(); Views.buildPart(B, D, chkGeo);
    chkView.set([{ builder: B }]);
    chkView.setView(S.checkView); chkView.fit(Views.bboxOf(chkGeo));
    chkView.cam.margin = 1.6; chkView.cam.dist *= 1.15;
    drawCheck();
    renderThumbs();
    // summary
    const [W, Dp, H] = chkDims.size;
    const mat = Tools.mat(S.part.material);
    const ops = Planner.makeOps(D);
    const warns = D.warns.map(w => `<div class="warn">⚠ ${esc(warnText(w))}</div>`).join('');
    const tools = [...new Set(D.bends.map(b => `${b.tool.punch.name} + ${b.tool.die.name} → r≈${f1(b.r)}` + (b.type === 'std' ? (b.cal ? ' · ✓ ' + T('calOk') : ' · ' + T('calEst')) : '')))];
    const uncal = D.bends.find(b => b.type === 'std' && !b.cal);
    $('#chkSummary').innerHTML = `
      <dl class="kv">
        <dt>${T('outer')}</dt><dd class="big-num">${f1(W)} × ${f1(Dp)} × ${f1(H)}</dd>
        <dt>${T('blank')}</dt><dd class="big-num" style="color:${PAL.dim}">${f1(D.flat.w)} × ${f1(D.flat.h)}</dd>
        <dt>${T('material')}</dt><dd>${T(S.part.material)} ${S.part.t} mm${S.part.film !== 'none' ? ' + ' + T('film') : ''}</dd>
        <dt>${T('bends')}</dt><dd>${D.bends.length} (${ops.length} ${T('steps').toLowerCase()})</dd>
        <dt>${T('weight')}</dt><dd>${f1(D.flat.weight)} kg</dd>
        <dt>K</dt><dd>${[...new Set(D.bends.map(b => b.K.toFixed(2)))].join(', ') || '—'}</dd>
      </dl>
      <div class="hint" style="margin-top:8px">${tools.map(esc).join('<br>')}</div>
      ${uncal ? `<button class="btn small" style="margin-top:8px" id="btnCalChk">📏 ${T('calibrate')}</button>` : ''}
      ${warns}`;
    requestAnimationFrame(() => Views.drawFlat($('#cvFlat'), D));
    if ($('#btnCalChk')) $('#btnCalChk').onclick = () => calSheet({ die: uncal.tool.die.id, punch: uncal.tool.punch.id });
    $('#chkMatch').checked = S.matched;
    $('#btnGenerate').disabled = !S.matched;
  }
  function drawCheck() {
    chkView.render();
    const ov = $('#ovCheck'), dpr = Math.min(window.devicePixelRatio || 1, 2), r = ov.getBoundingClientRect();
    const ctx = fitOverlay(ov, r, dpr);
    const name = chkView.cam.ortho ? S.checkView : 'iso';
    Views.drawDims(ctx, chkView, chkDims, name);
  }
  function renderThumbs() {
    const box = $('#chkThumbs');
    const names = [['front', 'front'], ['top', 'topv'], ['side', 'side']];
    box.innerHTML = names.map(([v, k]) => `<button class="thumb ${S.checkView === v ? 'on' : ''}" data-v="${v}"><canvas></canvas><span>${T(k)}</span></button>`).join('');
    const cam = Object.assign({}, chkView.cam);
    const bb = Views.bboxOf(chkGeo);
    $$('#chkThumbs .thumb').forEach(th => {
      const c = th.querySelector('canvas'), dpr = Math.min(window.devicePixelRatio || 1, 2), r = c.getBoundingClientRect();
      c.width = r.width * dpr; c.height = r.height * dpr;
      chkView.setView(th.dataset.v); chkView.fit(bb); chkView.cam.margin = 1.12;
      chkView.render();
      c.getContext('2d').drawImage(chkView.cv, 0, 0, chkView.cv.width, chkView.cv.height, 0, 0, c.width, c.height);
    });
    chkView.cam = cam; drawCheck();
  }
  function checkEvents() {
    $('#chkTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; setCheckView(b.dataset.v); });
    $('#chkThumbs').addEventListener('click', e => { const b = e.target.closest('.thumb'); if (!b) return; setCheckView(b.dataset.v); });
    $('#chkMatch').addEventListener('change', e => { S.matched = e.target.checked; $('#btnGenerate').disabled = !S.matched; });
    $('#btnBackEdit').addEventListener('click', () => go('part'));
    $('#btnGenerate').addEventListener('click', () => go('sim'));
    $('#btnDxf').addEventListener('click', () => {
      const blob = new Blob([Views.flatDXF(S.D)], { type: 'application/dxf' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      a.download = (S.part.name || 'flat') + `_${S.part.t}mm_${f1(S.D.flat.w)}x${f1(S.D.flat.h)}.dxf`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
  }
  function setCheckView(v) {
    S.checkView = v;
    $$('#chkTabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    $$('#chkThumbs .thumb').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    chkView.setView(v); chkView.fit(Views.bboxOf(chkGeo)); chkView.cam.margin = 1.6; chkView.cam.dist *= 1.15;
    chkView.lockOrtho = v !== 'iso';
    drawCheck();
  }

  // ================= SIMULATE =================
  let simView = null, raf = 0, lastT = 0;
  // ---- planner worker (keeps the phone responsive); falls back to the main thread ----
  const VERQ = (() => { const s = document.currentScript && document.currentScript.src; return s && s.includes('?') ? '?' + s.split('?')[1] : ''; })();
  let worker = null, workerBroken = false, wreq = 0;
  function getWorker() {
    if (worker || workerBroken || typeof Worker === 'undefined') return worker;
    try {
      const src = document.getElementById('workerSrc');
      worker = src ? new Worker(URL.createObjectURL(new Blob([src.textContent], { type: 'text/javascript' }))) : new Worker('js/worker.js' + VERQ);
    } catch (e) { workerBroken = true; worker = null; }
    return worker;
  }
  function planAsync(D, onProg, order) {
    const w = getWorker();
    if (!w) return Planner.plan(D, onProg, order);
    return new Promise((resolve, reject) => {
      const id = ++wreq;
      const fallback = () => { workerBroken = true; if (worker) worker.terminate(); worker = null; Planner.plan(D, onProg, order).then(resolve, reject); };
      w.onmessage = e => {
        const m = e.data; if (m.id !== id) return;
        if (m.prog != null) onProg(m.prog);
        else if (m.err) { console.warn('worker:', m.err); fallback(); }
        else { try { resolve(Planner.replay(D, m.done)); } catch (err) { console.warn(err); fallback(); } }
      };
      w.onerror = ev => { ev.preventDefault && ev.preventDefault(); fallback(); };
      S._cancel = () => { if (worker) worker.terminate(); worker = null; reject(new Error('cancel')); };
      w.postMessage({ id, part: JSON.parse(JSON.stringify(D.part)), lib: Tools.lib, cal: Tools.cal, order: order || null });
    });
  }
  async function ensurePlan() {
    const key = partKey();
    if (S.plan && S.planKey === key) return;
    S.cancelled = false;
    $('#busy').classList.add('on'); $('#busyBar').style.width = '0%';
    await new Promise(r => setTimeout(r, 30));
    try {
      S.plan = await planAsync(S.D, p => { $('#busyBar').style.width = Math.round(p * 100) + '%'; }, S.part.seqOrder);
      S.planKey = key; S.step = 0; S.prog = 0;
    } catch (e) {
      S.plan = null;
      if (e.message === 'cancel') { S.cancelled = true; toast(T('cancelled')); }
      else { console.error(e); toast(T('errorT') + ': ' + e.message); }
    }
    S._cancel = null;
    $('#busy').classList.remove('on');
  }
  function simFit() {
    const D = S.D, steps = S.plan.steps;
    const bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const grow = b => { for (let k = 0; k < 3; k++) { bb[k] = Math.min(bb[k], b[k]); bb[k + 3] = Math.max(bb[k + 3], b[k + 3]); } };
    if (S.simView === 'part') { grow(Views.bboxOf(Model.geometry(D, finalAng(D)))); grow(Views.bboxOf(Model.geometry(D, {}))); }
    else for (const s of steps) for (const p of [0, 1]) { const ps = Planner.animPose(D, s, p * 0.82); grow(Views.bboxOf(ps.geo, ps.T)); }
    if (S.simView !== 'part') { grow([-40, -60, -50, 40, 80, 90]); }
    if (S.simView === 'end') { bb[0] = -10; bb[3] = 10; simView.fit(bb); simView.cam.margin = 1.08; return; }
    if (S.simView === 'machine') {
      // look at the near end of the bend: cross-section stays readable for long parts
      const ry = Math.max(bb[4] - bb[1], bb[5] - bb[2], 120) / 2;
      const x0 = bb[0];
      simView.fit([x0, bb[1], bb[2], x0 + Math.min(bb[3] - bb[0], ry * 2.5), bb[4], bb[5]]);
      simView.cam.dist *= 1.1;
      return;
    }
    simView.fit(bb);
  }
  async function renderSim() {
    if (!S.D) return;
    if (!simView) {
      simView = new R3D.View($('#cvSim'));
      simView.onChange = drawSim;
      simView.onDouble = () => { setSimView(S.simView); };
    }
    await ensurePlan();
    if (!S.plan) { if (S.cancelled && S.screen === 'sim') go('check'); return; }
    setSimView(S.simView, true);
    renderStepsList(); renderSetup(); renderToolPick(); renderStations(); renderProd(); renderStepCard(); drawSim();
  }
  function setSimView(v, quiet) {
    S.simView = v;
    $$('#simTabs button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    simView.setView(v === 'part' ? 'iso' : v); simView.lockOrtho = v === 'end';
    if (S.plan && S.plan.steps.length) simFit();
    if (!quiet) drawSim();
  }
  function curStep() { return S.plan && S.plan.steps[S.step]; }
  function drawSim() {
    if (!simView || !S.plan) return;
    const D = S.D, st = curStep();
    const B = new R3D.Builder(), Bm = new R3D.Builder();
    let pose = null;
    if (!st) {
      const geo = Model.geometry(D, {}); Views.buildPart(B, D, geo);
    } else if (S.simView === 'part') {
      pose = Planner.animPose(D, st, S.prog);
      Views.buildPart(B, D, pose.geo, null, { zoneBend: st.op.bend });
    } else {
      pose = Planner.animPose(D, st, S.prog);
      const hits = (!st.ok && st.hits && S.prog > 0.5) ? new Set(st.hits) : null;
      const hitsMapped = hits ? new Set(pose.geo.pieces.filter(pc => st.hits.some(h => h.chain === pc.chain && h.reg === pc.reg && h.kind === pc.kind))) : null;
      Views.buildPart(B, D, pose.geo, pose.T, { zoneBend: st.op.bend, hits: hitsMapped });
      S._sec = { pose, hits: hitsMapped, bend: st.op.bend };
      Views.buildMachine(B, D, st, pose.punchZ, st.op.kind === 'close' ? null : st.gauge);
      Views.buildMachineBody(Bm, st, pose.punchZ, Math.max(600, (st.dieX[1] - st.dieX[0]) / 2 + 300));
    }
    simView.set([{ builder: B }, { builder: Bm, alpha: S.simView === 'end' ? 0.85 : 0.22 }]);
    simView.render();
    // overlay
    const ov = $('#ovSim'), dpr = Math.min(window.devicePixelRatio || 1, 2), r = ov.getBoundingClientRect();
    const ctx = fitOverlay(ov, r, dpr);
    if (st && S.simView === 'end' && S._sec && S._sec.pose === pose) {
      // thin sheet is sub-pixel in section view: draw its profile thick
      const { hits, bend } = S._sec;
      ctx.lineJoin = 'round';
      for (const pc of pose.geo.pieces) {
        const c = pc.c.map(p => G.tApply(pose.T, p));
        const q = (c[0][0] + c[1][0] > c[4][0] + c[5][0]) ? c.slice(0, 4) : c.slice(4, 8);
        const pts = q.map(p => simView.project(p));
        const hit = hits && hits.has(pc), zone = pc.chain === bend.edge && pc.reg === bend.idx + 0.5;
        ctx.strokeStyle = hit ? PAL.red : zone ? PAL.zone : (S.part.film !== 'none' ? PAL.blue : PAL.ink);
        ctx.lineWidth = 3.2;
        ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.closePath(); ctx.stroke();
      }
    }
    if (st && S.simView !== 'part' && st.op.kind !== 'close' && st.gauge != null) {
      const x = S.simView === 'end' ? 0 : st.dieX[1] + 20;
      const a = simView.project([x, 0, 2]), b = simView.project([x, st.gauge, 2]);
      ctx.strokeStyle = PAL.blue; ctx.fillStyle = PAL.blue; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      ctx.font = '800 14px system-ui'; ctx.textAlign = 'center';
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 12], txt = 'X ' + f1(st.gauge);
      const tw = ctx.measureText(txt).width + 10;
      ctx.fillStyle = 'rgba(255,255,255,.95)'; ctx.fillRect(m[0] - tw / 2, m[1] - 10, tw, 20);
      ctx.fillStyle = PAL.blue; ctx.textBaseline = 'middle'; ctx.fillText(txt, m[0], m[1]);
    }
    // badge
    const badge = $('#simBadge');
    if (st) {
      const angNow = pose ? Math.max(0, 180 - pose.g) : 0;
      const bh = `<span>${T('step')} ${S.step + 1} ${T('of')} ${S.plan.steps.length} · ${esc(opTitle(st))}</span><span>${f1(angNow)}°</span>`;
      if (badge._h !== bh) { badge.innerHTML = bh; badge._h = bh; } // only touch the DOM when the text changed
      badge.classList.toggle('bad', !st.ok);
    } else badge.textContent = '—';
    const N = S.plan.steps.length || 1;
    $('#pSlider').value = Math.round((S.step + S.prog) / N * 1000);
  }
  // big angle label of a step
  const angLabel = st => st.op.kind === 'close' ? 'HEM' : st.op.kind === 'jog' ? 'JOG ' + f1(st.op.bend.jog.H) : f1(180 - st.op.target) + '°';
  function opTitle(st) {
    const b = st.op.bend, k = st.op.kind;
    const lab = k === 'pre' ? T('preOp') : k === 'close' ? (b.hem && b.hem !== 'closed' ? T('hs_' + b.hem) + ' · ' + T('closeOp') : T('closeOp')) : k === 'jog' ? T('jogOp') : b.type === 'joggle' ? T('jogBend') : T('bendOp');
    return `${lab} · ${T('e' + b.edge)} ${b.fi + 1}`;
  }
  function issueText(i) {
    if (i.code === 'overLoad') return T('i_overLoad', Object.assign({}, i, { w: T('lw_' + i.w), s: i.s ? T('tryDie', { s: i.s }) : '' }));
    return T('i_' + i.code, i);
  }
  function segText(fit) {
    if (!fit || !fit.parts.length) return f1(fit ? fit.sum : 0) + ' ' + T('mm');
    const c = {}; fit.parts.forEach(p => { const k = p.len + (p.horn ? 'H' : ''); c[k] = (c[k] || 0) + 1; });
    return `${f1(fit.sum)} mm = ` + Object.entries(c).sort((a, b) => parseFloat(b[0]) - parseFloat(a[0])).map(([k, n]) => (n > 1 ? n + '×' : '') + k.replace('H', ' ' + T('horn'))).join(' + ');
  }
  function handText(st) {
    const h = st.handling, hand = [];
    if (st.idx === 0) hand.push(T('keep'));
    else { if (h.flip) hand.push(T('flip')); if (h.endFlip) hand.push(T('flipTurn')); if (h.turn === 90) hand.push(T('turn90')); else if (h.turn === 180) hand.push(T('turn180')); else if (h.turn) hand.push(T('turnA', { v: h.turn })); if (!hand.length) hand.push(T('keep')); }
    return hand;
  }
  // ---- operator mode: one big step at a time ----
  function renderOp() {
    if (!S.op || !S.plan) return;
    const N = S.plan.steps.length, done = S.step >= N - 1 && S.prog >= 1 && S.opDone;
    const st = curStep(), el = $('#opPanel');
    el.classList.toggle('roll', el._st !== undefined && el._st !== S.step); el._st = S.step;
    const nav = `<div class="op-nav"><button class="btn big" data-op="prev">◀ ${T('opBack')}</button>
      <button class="btn big" data-op="replay" aria-label="${T('aReplay')}">↻</button>
      <button class="btn big primary" data-op="next">${done ? T('opAgain') : T('opNext') + ' ▶'}</button></div>`;
    if (done || !st) {
      el.innerHTML = `<div class="op-top"><b>✓</b><button class="btn small" data-op="exit">✕ ${T('opExit')}</button></div>
        <div class="op-finish">✓ ${T('opDone')}</div>${nav}`;
      return;
    }
    const b = st.op.bend, incl = st.op.kind === 'close' ? 0 : 180 - st.op.target;
    const mat = Tools.mat(S.part.material);
    const sbi = b.type === 'std' && st.op.kind === 'bend' ? Model.springback(S.part, b, st.die.id, st.punch.id) : null, sb = sbi ? sbi.sb : 0;
    const filmInside = (S.part.film === 'top' && b.sign > 0) || (S.part.film === 'bottom' && b.sign < 0);
    const hand = handText(st), act = st.idx > 0 && (st.handling.flip || st.handling.turn || st.handling.endFlip);
    el.innerHTML = `<div class="op-top"><b>${T('step')} ${st.idx + 1} / ${N}</b><span>${esc(opTitle(st))}</span><button class="btn small" data-op="exit">✕ ${T('opExit')}</button></div>
      <div class="op-hand ${act ? 'act' : ''}">${act ? '⚠ ' + T('opDo') + ': ' : ''}${esc(hand.join(', '))}${S.part.film !== 'none' ? `<small>${filmInside ? T('filmUp') : T('filmDown')}</small>` : ''}</div>
      <div class="op-main">
        <div class="op-ang ${b.sign > 0 ? 'up' : 'down'}"><b>${angLabel(st)}</b><span>${b.sign > 0 ? '↑ ' + T('up') : '↓ ' + T('down')}</span>${sb ? `<small>${sbText(incl, sbi)}</small>` : ''}</div>
        ${st.op.kind !== 'close' ? `<div class="op-x"><small>X</small><b>${f1(st.gauge)}</b><span>${T('mm')}</span>${st.R > 0.5 ? `<em>R ${f1(st.R)}</em>` : ''}</div>` : ''}
        ${(() => { const r = cncRow(st); return `<div class="op-x op-y"><small>${T('cncY')}</small><b>${yText(r)}</b><span>${r.y == null ? '' : T('mm')}</span></div>`; })()}
      </div>
      ${st.op.kind !== 'close' && st.fingers ? `<div class="op-fing">${gaugeText(st)}</div>` : ''}
      ${sbi ? measHtml(incl, sb) : ''}
      <div class="op-tools">${st.station != null && st.station >= 0 ? `<span class="st">${T('station')} ${st.station + 1}</span>` : ''}<span>${esc(st.punch.name)}</span><span>${esc(st.die.name)}</span><span>${f1(st.force)} t</span></div>
      ${st.issues.map(i => `<div class="warn ${st.ok ? '' : 'bad'}">⚠ ${esc(issueText(i))}</div>`).join('')}
      ${nav}`;
    bindMeas(el, st, incl, sb);
  }
  // ---- backgauge text, springback text and "measured angle" learning ----
  function gaugeText(st) {
    if (st.gauge == null) return '';
    const f = (st.fingers || []).map(x => (x >= 0 ? '+' : '−') + f1(Math.abs(x))).join(' / ');
    return `R ${f1(st.R || 0)} ${T('mm')}` + (f ? ` · ${T('fingers')} Z ${f}` : '');
  }
  function sbText(incl, sbi) {
    return sbi.learned ? T('springbackL', { a: f1(incl - sbi.sb), s: f1(sbi.sb), n: sbi.n }) : T('springback', { a: f1(incl - sbi.sb), s: f1(sbi.sb) });
  }
  const measHtml = (incl, sb) => `<div class="meas"><label>${T('measAng', { p: f1(incl - sb) })}<input class="num" type="text" inputmode="decimal" data-meas placeholder="${f1(incl)}"></label><button class="btn" data-meas-save>✓ ${T('learn')}</button></div>`;
  function bindMeas(el, st, incl, sb) {
    const btn = el.querySelector('[data-meas-save]'); if (!btn) return;
    btn.onclick = () => {
      const M = parseFloat(String(el.querySelector('[data-meas]').value).replace(',', '.'));
      const P = incl - sb;
      if (!(M > 0 && M < 180) || Math.abs(M - incl) > 20) { toast(T('measBad')); return; }
      Tools.addCal({ material: S.part.material, t: +S.part.t, die: st.die.id, punch: st.punch.id, sbr: (M - P) / (180 - M), sb: M - P, prog: P, meas: M });
      toast(T('learned', { s: f1(M - P) }));
      renderStepCard();
    };
  }
  function opAction(k) {
    const N = S.plan.steps.length;
    if (k === 'exit') return history.back();
    if (k === 'replay') { if (S.opDone) return; S.prog = 0; playOne(); return; }
    if (k === 'prev') { pause(); S.opDone = false; if (S.prog > 0.05 && S.step >= 0) { S.prog = 0; } else S.step = Math.max(0, S.step - 1); S.prog = 0; renderStepCard(); drawSim(); return; }
    if (k === 'next') {
      if (S.opDone) { S.opDone = false; S.step = 0; S.prog = 0; renderStepCard(); drawSim(); return; }
      if (S.step >= N - 1 && S.prog >= 1) { S.opDone = true; renderOp(); return; }
      if (S.prog >= 1 || S.prog > 0.05) { if (S.step < N - 1) { S.step++; S.prog = 0; } else { S.opDone = true; renderOp(); return; } }
      renderStepCard(); playOne();
    }
  }
  function playOne() { S.playOnce = true; play(); }
  function enterOp() {
    if (!S.plan || !S.plan.steps.length) return;
    S.op = true; S.opDone = false; S.prevView = S.simView;
    document.body.classList.add('op');
    history.pushState({ scr: 'sim', op: true }, '', '#sim-op');
    if (document.documentElement.requestFullscreen && !document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => { });
    setSimView('end');
    renderOp(); window.scrollTo(0, 0); saveView();
  }
  function exitOp() {
    if (!S.op) return;
    S.op = false; pause();
    document.body.classList.remove('op');
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => { });
    setSimView(S.prevView || 'machine');
    renderStepCard();
  }
  // ---- keep the screen on while simulating ----
  let wakeLock = null;
  async function updateWake() {
    const want = S.screen === 'sim' && document.visibilityState === 'visible';
    try {
      if (want && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
      else if (!want && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
    } catch (e) { wakeLock = null; }
  }
  function renderStepCard() {
    saveView();
    if (S.op) renderOp();
    const st = curStep(), el = $('#stepCard');
    el.classList.toggle('roll', el._st !== undefined && el._st !== S.step); el._st = S.step;
    if (!st) { el.innerHTML = `<div class="warn ok">✓ ${T('allOk')}</div>`; return; }
    const b = st.op.bend, mat = Tools.mat(S.part.material);
    const incl = st.op.kind === 'close' ? 0 : 180 - st.op.target;
    const sbi = b.type === 'std' && st.op.kind === 'bend' ? Model.springback(S.part, b, st.die.id, st.punch.id) : null, sb = sbi ? sbi.sb : 0;
    const filmInside = (S.part.film === 'top' && b.sign > 0) || (S.part.film === 'bottom' && b.sign < 0);
    const hand = handText(st);
    el.innerHTML = `
      <h3>${T('step')} ${st.idx + 1} ${T('of')} ${S.plan.steps.length}</h3>
      <div class="sub">${esc(opTitle(st))}<span class="mv"><button class="btn small" data-mv="-1" ${st.idx === 0 ? 'disabled' : ''}>▲ ${T('earlier')}</button><button class="btn small" data-mv="1" ${st.idx === S.plan.steps.length - 1 ? 'disabled' : ''}>▼ ${T('later')}</button></span></div>
      <div class="op-big"><span class="ang">${angLabel(st)}</span>
        <span class="dir" style="background:${b.sign > 0 ? PAL.blueL : PAL.redL};color:${b.sign > 0 ? PAL.blue : PAL.red2}">${b.sign > 0 ? '↑ ' + T('up') : '↓ ' + T('down')}</span>
        <span class="hint">L ${f1(S.D.chains[b.edge].len)} ${T('mm')}</span></div>
      <div class="tile-grid">
        ${st.op.kind !== 'close' ? `<div class="tile gauge wide"><small>${T('gauge')}</small><b>${f1(st.gauge)} ${T('mm')}</b><i>${st.place === 'front' ? T('flangeFront') : T('flangeBack')}</i><i>${gaugeText(st)}</i></div>` : ''}
        ${cncTile(st)}
        ${st.station != null && st.station >= 0 ? `<div class="tile wide st-tile"><small>${T('station')}</small><b>${st.station + 1}</b><i>${stationPos(st.station)}</i></div>` : ''}
        <div class="tile"><small>${T('punch')}</small><b>${esc(st.punch.name)}</b><i>${esc(segText(st.punchSegs))}</i></div>
        <div class="tile"><small>${T('die')}</small><b>${esc(st.die.name)}</b><i>${esc(segText(st.dieSegs))}</i></div>
        <div class="tile"><small>${T('force')}</small><b>${f1(st.force)} ${T('t')}</b><i>/ ${Tools.lib.machine.tonnage} ${T('t')}${st.tpm ? ` · ${f1(st.tpm)} ${T('t')}/${T('m1')}` : ''}</i></div>
        <div class="tile"><small>${T('handling')}</small><b style="font-size:15px">${esc(hand.join(', '))}</b>${S.part.film !== 'none' ? `<i>${filmInside ? T('filmUp') : T('filmDown')}</i>` : ''}</div>
        ${sb ? `<div class="tile wide"><i>${sbText(incl, sbi)}</i></div>` : ''}
      </div>
      ${st.issues.map(i => `<div class="warn ${st.ok ? '' : 'bad'}">⚠ ${esc(issueText(i))}</div>`).join('')}
      ${sbi ? measHtml(incl, sb) : ''}
      <div class="step-tools">${stepToolsHtml(st)}</div>`;
    bindMeas(el, st, incl, sb);
    el.querySelectorAll('[data-mv]').forEach(b => b.onclick = () => moveStep(st.idx, +b.dataset.mv));
    el.querySelector('.step-tools').addEventListener('click', e => {
      const c = e.target.closest('button'); if (!c || c.disabled) return;
      if (c.dataset.rec) return setStepTool(st, null);
      if (c.classList.contains('on')) return;
      setStepTool(st, { [c.dataset.k]: c.dataset.id });
    });
    $$('#stepsList .sl').forEach(x => x.classList.toggle('on', +x.dataset.i === S.step));
  }
  const shortName = n => n.replace(/^Gooseneck\s*/i, '').replace(/\s*punch/i, '');
  function stepToolsHtml(st) {
    let o = st._opts;
    if (!o) { try { o = st._opts = Planner.toolOptions(S.D, st); } catch (e) { console.error(e); return ''; } }
    if (o.fixed) return `<div class="lbl">${T('stepTools')}</div><div class="hint">${T(o.stations ? 'stationTools' : 'fixedTools')}</div>`;
    const row = (k, list) => `<div class="chips tchips">${list.map(x => {
      const on = st[k] === x.tool, rec = o.rec[k] === x.tool.id, off = !x.ok && !on;
      return `<button class="chip tc ${on ? 'on' : ''}" data-k="${k}" data-id="${x.tool.id}" ${off ? 'disabled' : ''}>${rec ? '★ ' : ''}${esc(shortName(x.tool.name))}${off ? `<small>${T('why_' + x.why)}</small>` : ''}</button>`;
    }).join('')}</div>`;
    const own = (S.part.stepTool || {})[st.op.bend.id];
    return `<div class="row-between"><div class="lbl">${T('stepTools')}</div>${own ? `<button class="btn small" data-rec="1">↺ ${T('useRec')}</button>` : ''}</div>
      <small class="tl">${T('punch')}</small>${row('punch', o.punches)}
      <small class="tl">${T('die')}</small>${row('die', o.dies)}
      <div class="hint">${T('greyNote')}</div>`;
  }
  async function setStepTool(st, pick) {
    const id = st.op.bend.id, opId = st.op.id;
    const all = Object.assign({}, S.part.stepTool);
    if (pick) all[id] = Object.assign({}, all[id], pick); else Reflect.deleteProperty(all, id);
    S.part.stepTool = all;
    // keep the current bend order; only a full reset lets the planner reorder
    S.part.seqOrder = Object.keys(all).length ? S.plan.steps.map(s => s.op.id) : null;
    const w0 = S.D.flat.w, h0 = S.D.flat.h;
    savePart(); derive(); if (!S.D) return;
    S.plan = null; await renderSim();
    const i = S.plan.steps.findIndex(s => s.op.id === opId);
    if (i >= 0) gotoStep(i);
    const w1 = S.D.flat.w, h1 = S.D.flat.h;
    toast(Math.abs(w1 - w0) + Math.abs(h1 - h0) > 0.05 ? T('flatChanged', { v: f1(w1) + ' × ' + f1(h1) }) : T('toolChanged'));
  }
  function renderStepsList() {
    const P = S.plan;
    const sm = planSummary(P);
    $('#stepsList').innerHTML = (P.ok ? `<div class="warn ok">✓ ${T('allOk')}</div>` : `<div class="warn bad">⚠ ${T('hasIssues')}</div>`) +
      `<div class="plan-sum"><span>${T(Model.stationsOf(S.part) ? 'sumLineSt' : 'sumLine', sm)}</span>${S.part.seqOrder ? `<button class="btn small" data-auto="1">🔒 ${T('manualOrder')} · ↺ ${T('autoOrder')}</button>` : ''}</div>` +
      P.steps.map((s, i) => `<button class="sl ${i === S.step ? 'on' : ''} ${s.ok ? '' : 'bad'}" data-i="${i}"><span class="n">${i + 1}</span>
      <span class="d"><b>${esc(opTitle(s))} · ${angLabel(s)} ${s.op.bend.sign > 0 ? '↑' : '↓'}</b>
      <small>${(S.part.stepTool || {})[s.op.bend.id] ? '✎ ' : ''}${esc(s.punch.name)} / ${esc(s.die.name)}${s.op.kind !== 'close' ? ' · X ' + f1(s.gauge) : ''}</small></span></button>`).join('') +
      `<button class="sl" data-i="${P.steps.length}"><span class="n">✓</span><span class="d"><b>${T('done')}</b></span></button>`;
  }
  // setups, flips and turns of a plan (to compare orders)
  function planSummary(P) {
    let setups = 0, flips = 0, turns = 0, prev = null;
    for (const s of P.steps) {
      const k = s.punch.id + '/' + s.die.id + (s.station != null ? '@' + s.station : '');
      if (k !== prev) setups++; prev = k;
      if (s.idx > 0) { if (s.handling.flip || s.handling.endFlip) flips++; if (s.handling.turn) turns++; }
    }
    return { setups, flips, turns, bad: P.steps.filter(s => !s.ok).length };
  }
  // move a step earlier/later; the planner then re-checks that exact order
  async function moveStep(i, d) {
    const ids = S.plan.steps.map(s => s.op.id), j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    const ops = S.plan.ops;
    const okDeps = ids.every((id, k) => { const op = ops.find(o => o.id === id); return !op.dep || ids.indexOf(op.dep) < k; });
    if (!okDeps) { toast(T('hemOrder')); return; }
    const opId = ids[j];
    S.part.seqOrder = ids; savePart(); derive();
    S.plan = null; await renderSim();
    const n = S.plan.steps.findIndex(s => s.op.id === opId); if (n >= 0) gotoStep(n);
    const bad = S.plan.steps.filter(s => !s.ok).length; toast(bad ? T('orderBad', { n: bad }) : T('orderOk'));
  }
  async function autoOrder() {
    S.part.seqOrder = null; savePart(); derive(); S.plan = null; await renderSim(); toast(T('toolChanged'));
  }
  // ---- staged tooling (stations on the bed) ----
  function stationPos(i) {
    const L = Model.stationLayout(S.part, Tools.lib.machine.length).stations[i];
    return L ? `${T('onBed')} ${Math.round(L.x0)}–${Math.round(L.x1)} ${T('mm')}` : '';
  }
  function suggestStations() {
    const out = [];
    for (const s of (S.plan ? S.plan.steps : [])) {
      const L = Math.max(S.D.chains[s.op.bend.edge].len, s.punchSegs.sum);
      const ex = out.find(x => x.punch === s.punch.id && x.die === s.die.id);
      if (ex) ex.len = Math.max(ex.len, L); else out.push({ punch: s.punch.id, die: s.die.id, len: L });
    }
    out.forEach(x => { x.len = Math.ceil((x.len + 20) / 5) * 5; });
    return out;
  }
  function drawBed(cv) {
    const lay = Model.stationLayout(S.part, Tools.lib.machine.length), bed = Tools.lib.machine.length;
    const dpr = Math.min(window.devicePixelRatio || 1, 2), W = cv.clientWidth || 320, H = 86;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + 'px';
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    const s = (W - 16) / bed, X = x => 8 + x * s;
    ctx.fillStyle = PAL.line; ctx.fillRect(X(0), 50, bed * s, 10);
    ctx.fillStyle = PAL.ink2; ctx.font = '600 10px system-ui'; ctx.textAlign = 'left'; ctx.fillText('0', X(0), 74); ctx.textAlign = 'right'; ctx.fillText(bed + ' ' + T('mm'), X(bed), 74);
    const cols = [PAL.blue, PAL.green, PAL.zone, PAL.violet, PAL.teal, PAL.red2];
    lay.stations.forEach((st, i) => {
      const c = cols[i % cols.length], x0 = X(Math.max(0, st.x0)), w = Math.max(2, (Math.min(bed, st.x1) - Math.max(0, st.x0)) * s);
      ctx.fillStyle = c; ctx.fillRect(x0, 22, w, 26); ctx.fillStyle = c + '55'; ctx.fillRect(x0, 50, w, 10);
      ctx.fillStyle = '#fff'; ctx.font = '800 12px system-ui'; ctx.textAlign = 'center'; ctx.fillText(String(i + 1), x0 + w / 2, 40);
      const p = Tools.byId(st.punch), d = Tools.byId(st.die);
      ctx.fillStyle = PAL.ink; ctx.font = '600 9px system-ui';
      ctx.fillText(((p ? shortName(p.name) : '?') + ' / ' + (d ? d.name.replace('Radius die ', 'R') : '?')).slice(0, Math.max(4, Math.floor(w / 5))), x0 + w / 2, 16);
      ctx.fillStyle = PAL.ink2; ctx.fillText(Math.round(st.len) + '', x0 + w / 2, 84);
    });
    const wv = cv.nextElementSibling; if (wv && wv.classList.contains('bed-warn')) { wv.textContent = lay.over ? '⚠ ' + T('bedOver', { v: Math.round(lay.total) }) : ''; wv.hidden = !lay.over; }
  }
  function renderStations() {
    const el = $('#stationsCard'), on = !!S.part.useStations, ST = S.part.stations || [];
    const L = Tools.lib, pun = L.punches.filter(p => p.on), dies = L.dies.filter(d => d.on);
    const opt = (list, cur) => list.map(x => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    el.innerHTML = `<label class="tick-line"><input type="checkbox" id="stOn" ${on ? 'checked' : ''}><span><b>${T('useStations')}</b><small>${T('stationsHint')}</small></span></label>
      ${on ? `${ST.map((s, i) => `<div class="st-row"><span class="no">${i + 1}</span>
          <select class="txt" data-sp="${i}">${opt(pun, s.punch)}</select><select class="txt" data-sd="${i}">${opt(dies, s.die)}</select>
          <input class="num" type="text" inputmode="decimal" data-sl="${i}" value="${s.len}"><button class="btn small danger" data-sx="${i}">✕</button></div>`).join('')}
        <div class="row" style="margin-top:8px"><button class="btn" id="stAdd">＋ ${T('addStation')}</button><button class="btn" id="stSug">⟳ ${T('suggestStations')}</button></div>
        <canvas class="bed" id="cvBed"></canvas><div class="warn bad bed-warn" hidden></div>
        <button class="btn primary big" style="width:100%;margin-top:8px" id="stGo">${T('regenStations')}</button>` : ''}`;
    if (on) requestAnimationFrame(() => drawBed($('#cvBed')));
    const regen = async () => {
      S.part.seqOrder = null; S.part.stepTool = {}; savePart(); derive(); if (!S.D) return;
      S.plan = null; await renderSim(); toast(T('toolChanged'));
    };
    el.onchange = e => {
      const t = e.target;
      if (t.id === 'stOn') {
        S.part.useStations = t.checked;
        if (t.checked && !(S.part.stations && S.part.stations.length)) S.part.stations = suggestStations();
        regen(); return;
      }
      const st = S.part.stations;
      if (t.dataset.sp != null) st[+t.dataset.sp].punch = t.value;
      if (t.dataset.sd != null) st[+t.dataset.sd].die = t.value;
      if (t.dataset.sl != null) { const v = parseFloat(t.value.replace(',', '.')); if (v > 0) st[+t.dataset.sl].len = v; }
      savePart(); drawBed($('#cvBed'));
    };
    el.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'stGo') return regen();
      if (b.id === 'stSug') { S.part.stations = suggestStations(); savePart(); renderStations(); return; }
      if (b.id === 'stAdd') { const p = pun.find(x => x.kind === 'gooseneck') || pun.find(Tools.isBendPunch) || pun[0], d = dies.find(x => x.kind === 'v') || dies[0]; (S.part.stations = S.part.stations || []).push({ punch: p.id, die: d.id, len: 500 }); savePart(); renderStations(); return; }
      if (b.dataset.sx != null) { S.part.stations.splice(+b.dataset.sx, 1); savePart(); renderStations(); }
    };
  }
  // ---- cycle time and batch estimate ----
  function cycleTime(P) {
    const pr = Tools.lib.prefs, stations = !!Model.stationsOf(S.part);
    let part = pr.tLoad + pr.tUnload, setups = 0, prev = null;
    for (const s of P.steps) {
      part += pr.tPos + pr.tStroke;
      if (s.idx > 0) { if (s.handling.flip || s.handling.endFlip) part += pr.tFlip; if (s.handling.turn) part += pr.tTurn; }
      const k = s.punch.id + '/' + s.die.id + '@' + s.station;
      if (k !== prev) { if (stations && prev != null) part += pr.tWalk; setups++; }
      prev = k;
    }
    // batches are run step by step, so each setup is done once per batch; stations are set up once
    const setupN = stations ? 1 : setups;
    return { part, setupN, setupT: setupN * pr.tSetup };
  }
  const fmtT = s => s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
  function renderProd() {
    const el = $('#prodCard'), meta = S.part.meta || {}, q = Math.max(1, +meta.qty || 1);
    const c = cycleTime(S.plan);
    el.innerHTML = `<div class="prod"><label class="field"><span>${T('qty')}</span><input class="num" type="text" inputmode="numeric" id="qtyIn" value="${q}"></label>
      <dl class="kv"><dt>${T('perPart')}</dt><dd class="big-num">≈ ${fmtT(c.part)}</dd>
      <dt>${T('batch')} × ${q}</dt><dd>≈ ${fmtT(c.part * q + c.setupT)}</dd>
      <dt>${T('setupTime')}</dt><dd>${c.setupN} × ${fmtT(Tools.lib.prefs.tSetup)}</dd></dl></div>
      <p class="hint">${T('cycleHint')}</p>`;
    $('#qtyIn').onchange = e => { const v = Math.max(1, Math.round(parseFloat(e.target.value) || 1)); S.part.meta = Object.assign({}, S.part.meta, { qty: v }); savePart(); renderProd(); };
  }
  // tool setups: in station mode one entry per station (with bed position), else per tool change
  function setupGroups(P) {
    const groups = [], ST = Model.stationsOf(S.part);
    if (ST) {
      ST.forEach((x, i) => { const st = P.steps.filter(s => s.station === i); groups.push({ punch: Tools.byId(x.punch), die: Tools.byId(x.die), station: i, steps: st.map(s => s.idx + 1), seg: null, len: x.len }); });
      return groups;
    }
    for (const s of P.steps) {
      const g = groups[groups.length - 1];
      if (g && g.punch === s.punch && g.die === s.die) g.steps.push(s.idx + 1);
      else groups.push({ punch: s.punch, die: s.die, station: null, steps: [s.idx + 1], seg: s.punchSegs });
    }
    return groups;
  }
  const setupSub = g => `${T('steps')}: ${g.steps.join(', ') || '—'} · ${g.station != null ? f1(g.len) + ' mm · ' + stationPos(g.station) : T('punch') + ' ' + esc(segText(g.seg))}`;
  function renderSetup() {
    $('#setupList').innerHTML = setupGroups(S.plan).map((g, i) => `<div class="setup-item"><span class="no">${i + 1}</span><div><b>${g.station != null ? T('station') + ' ' + (g.station + 1) + ': ' : ''}${esc(g.punch ? g.punch.name : '?')} + ${esc(g.die ? g.die.name : '?')}</b>
      <small>${setupSub(g)}</small></div></div>`).join('');
  }
  // ---- available tools (tick chips), shown on Check and Simulate ----
  function availHtml(withBtn) {
    const L = Tools.lib, av = S.part.avail || {};
    const pun = L.punches.filter(p => p.on && Model.isChoice(p)), dies = L.dies.filter(d => d.on && Model.isChoice(d));
    const used = withBtn && S.plan ? new Set(S.plan.steps.flatMap(s => [s.punch.id, s.die.id])) : new Set();
    const chip = (k, x) => { const on = !av[k] || av[k].includes(x.id);
      return `<button class="chip tc tick ${on ? 'on' : ''}" data-k="${k}" data-id="${x.id}">${on ? '☑' : '☐'} ${esc(shortName(x.name))}${used.has(x.id) ? `<small>● ${T('usedMark')}</small>` : ''}</button>`; };
    return `${S.part.useStations ? `<p class="hint">⚠ ${T('availStationsNote')}</p>` : ''}<small class="tl">${T('punch')}</small><div class="chips tchips">${pun.map(p => chip('punches', p)).join('')}</div>
      <small class="tl">${T('die')}</small><div class="chips tchips">${dies.map(d => chip('dies', d)).join('')}</div>
      <p class="hint">${T('availNote')}</p>${withBtn ? `<button class="btn primary big" id="tpGo">${T('regen')}</button>` : ''}`;
  }
  function bindAvail(el, withBtn) {
    el.innerHTML = availHtml(withBtn);
    el.onclick = async e => {
      const c = e.target.closest('button'); if (!c) return;
      if (c.id === 'tpGo') return regenAvail();
      const L = Tools.lib, k = c.dataset.k;
      const all = (k === 'punches' ? L.punches : L.dies).filter(x => x.on && Model.isChoice(x)).map(x => x.id);
      const av = Object.assign({}, S.part.avail);
      let cur = av[k] ? av[k].slice() : all.slice();
      cur = cur.includes(c.dataset.id) ? cur.filter(i => i !== c.dataset.id) : cur.concat(c.dataset.id);
      if (!cur.length) { toast(T('needOne')); return; }
      av[k] = cur.length === all.length ? undefined : cur;
      S.part.avail = (av.punches || av.dies) ? av : undefined;
      savePart();
      if (withBtn) bindAvail(el, withBtn);
      else { derive(); renderCheck(); } // flat length may change with the die
    };
  }
  async function regenAvail() {
    // drop per-step picks of tools that are no longer ticked; allow reordering
    const { P, Dz } = Model.availTools(S.part), ids = new Set(P.concat(Dz).map(x => x.id));
    const st = {};
    for (const [bid, v] of Object.entries(S.part.stepTool || {})) {
      const n = {}; if (v.punch && ids.has(v.punch)) n.punch = v.punch; if (v.die && ids.has(v.die)) n.die = v.die;
      if (n.punch || n.die) st[bid] = n;
    }
    S.part.stepTool = st; S.part.seqOrder = null; S.part.tool = undefined;
    const w0 = S.D.flat.w, h0 = S.D.flat.h;
    savePart(); derive(); if (!S.D) return;
    S.plan = null; await renderSim();
    const w1 = S.D.flat.w, h1 = S.D.flat.h;
    toast(Math.abs(w1 - w0) + Math.abs(h1 - h0) > 0.05 ? T('flatChanged', { v: f1(w1) + ' × ' + f1(h1) }) : T('toolChanged'));
    window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
  }
  function renderToolPick() { bindAvail($('#toolPick'), true); }
  function simEvents() {
    $('#simTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setSimView(b.dataset.v); });
    $('#pPlay').addEventListener('click', () => { S.playing ? pause() : play(); });
    $('#pPrev').addEventListener('click', () => gotoStep(S.prog > 0.05 ? S.step : S.step - 1));
    $('#pNext').addEventListener('click', () => gotoStep(S.step + 1));
    $('#pSpeed').addEventListener('click', () => { S.speed = S.speed === 1 ? 2 : S.speed === 2 ? 0.5 : 1; $('#pSpeed').textContent = S.speed + '×'; });
    $('#pSlider').addEventListener('input', e => {
      pause(); const N = S.plan.steps.length; const v = +e.target.value / 1000 * N;
      const st = Math.min(N - 1, Math.floor(v)); const changed = st !== S.step; S.step = st; S.prog = Math.min(1, v - st);
      if (changed) renderStepCard(); drawSim();
    });
    $('#stepsList').addEventListener('click', e => {
      if (e.target.closest('[data-auto]')) return autoOrder();
      const b = e.target.closest('.sl'); if (b) gotoStep(+b.dataset.i, true);
    });
  }
  function gotoStep(i, end) {
    pause(); const N = S.plan.steps.length;
    if (i >= N) { S.step = N - 1; S.prog = 1; }
    else { S.step = Math.max(0, i); S.prog = end ? 0 : 0; }
    renderStepCard(); drawSim();
  }
  function play() {
    if (!S.plan || !S.plan.steps.length) return;
    if (S.step >= S.plan.steps.length - 1 && S.prog >= 1) { S.step = 0; S.prog = 0; renderStepCard(); }
    S.playing = true; $('#pPlay').textContent = '⏸'; lastT = performance.now();
    cancelAnimationFrame(raf); raf = requestAnimationFrame(tick);
  }
  function pause() { S.playing = false; S.playOnce = false; $('#pPlay').textContent = '▶'; cancelAnimationFrame(raf); }
  function tick(now) {
    if (!S.playing) return;
    const dt = Math.min(0.1, (now - lastT) / 1000); lastT = now;
    S.prog += dt * S.speed / 3.2;
    if (S.playOnce && S.prog >= 1) { S.prog = 1; drawSim(); pause(); if (S.op) renderOp(); return; }
    if (S.prog >= 1) {
      if (S.step < S.plan.steps.length - 1) { S.step++; S.prog = 0; renderStepCard(); }
      else { S.prog = 1; drawSim(); pause(); return; }
    }
    drawSim();
    raf = requestAnimationFrame(tick);
  }

  // ================= NAV =================
  function updateNav() {
    const ok = S.D && !S.D.errors.length;
    const btns = $$('#stepsNav button');
    btns[1].disabled = !ok; btns[2].disabled = !ok || !S.matched;
  }
  async function go(scr, noPush) {
    if (scr !== 'part' && !(S.D && !S.D.errors.length)) { toast(T('fixFirst')); return; }
    if (scr === 'sim' && !S.matched) scr = 'check';
    pause();
    if (S.op && scr !== 'sim') { S.op = false; document.body.classList.remove('op'); }
    S.screen = scr;
    updateWake();
    $$('.scr').forEach(s => s.classList.toggle('on', s.id === 'scr-' + scr));
    $$('#stepsNav button').forEach(b => b.classList.toggle('on', b.dataset.scr === scr));
    $('#stepsNav').dataset.i = ['part', 'check', 'sim'].indexOf(scr);
    if (!noPush) history.pushState({ scr }, '', '#' + scr);
    window.scrollTo(0, 0);
    if (scr === 'part') { updatePreview(); }
    if (scr === 'check') renderCheck();
    if (scr === 'sim') await renderSim();
    saveView();
  }

  // ================= MENU / SHEETS =================
  let sheetT = 0;
  function openSheet(title, html, onBind) {
    clearTimeout(sheetT); $('#sheet').classList.remove('out'); $('#sheetBg').classList.remove('out');
    // fresh body element each time, so click handlers of an earlier sheet never pile up
    const old = $('#sheetBody'), nb = old.cloneNode(false); old.replaceWith(nb);
    $('#sheetTitle').textContent = title; nb.innerHTML = html;
    const sh = $('#sheet'), wasOpen = sh.classList.contains('on');
    if (!wasOpen) sheetOpener = document.activeElement;
    sh.classList.add('on'); $('#sheetBg').classList.add('on');
    onBind && onBind($('#sheetBody'));
    // keyboard / screen reader: focus goes into the sheet (not into a field, so no phone keyboard pops up)
    if (!sh.contains(document.activeElement)) $('#sheetClose').focus({ preventScroll: true });
  }
  let sheetOpener = null;
  // Esc closes; focus can't wander behind an open sheet
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#sheet').classList.contains('on')) { e.preventDefault(); closeSheet(); } });
  document.addEventListener('focusin', e => {
    const sh = $('#sheet');
    if (sh.classList.contains('on') && !sh.classList.contains('out') && !sh.contains(e.target)) $('#sheetClose').focus({ preventScroll: true });
  });
  function closeSheet() {
    const sh = $('#sheet'), bg = $('#sheetBg');
    if (!sh.classList.contains('on')) return;
    clearTimeout(sheetT);
    const back = sheetOpener; sheetOpener = null;
    if (reduced()) { sh.classList.remove('on'); bg.classList.remove('on'); }
    else {
      sh.classList.add('out'); bg.classList.add('out');
      sheetT = setTimeout(() => { sh.classList.remove('on', 'out'); bg.classList.remove('on', 'out'); }, 200);
    }
    // after the sheet is marked closing, so the focus guard lets go
    if (back && back.isConnected && back.focus && back !== document.body && !/^(INPUT|TEXTAREA|SELECT)$/.test(back.tagName)) back.focus({ preventScroll: true });
  }
  const reduced = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function menu() {
    openSheet(T('menuT'), `${typeof Art !== 'undefined' ? `<img class="menu-art" src="${Art.sheetWide}" alt="">` : ''}
      <button class="menu-item" data-m="new">＋ ${T('newPart')}</button>
      <button class="menu-item" data-m="save">💾 ${T('save')}</button>
      <button class="menu-item" data-m="saved">📂 ${T('saved')}</button>
      <button class="menu-item" data-m="share">🔗 ${T('share')}</button>
      <button class="menu-item" data-m="cal">📏 ${T('calibrate')}</button>
      <button class="menu-item" data-m="tools">🛠 ${T('tools')}</button>
      <button class="menu-item" data-m="backup">⬇ ${T('backup')}</button>
      <button class="menu-item" data-m="restore">⬆ ${T('restore')}</button>
      <button class="menu-item" data-m="print">🖨 ${T('jobCard')}</button>
      <button class="menu-item" data-m="cnc">🖥 ${T('cnc')}</button>`, body => {
      body.addEventListener('click', e => {
        const m = e.target.closest('[data-m]'); if (!m) return;
        const k = m.dataset.m;
        if (k === 'new') { if (confirm(T('sure'))) { S.part = fromTpl('U'); S.part.edges.L.fl = []; S.part.edges.R.fl = []; S.lastBox = null; S.matched = false; renderPartAll(); go('part'); } closeSheet(); }
        if (k === 'save') saveDialog();
        if (k === 'saved') savedList();
        if (k === 'share') share();
        if (k === 'tools') toolsEditor();
        if (k === 'cal') calSheet();
        if (k === 'backup') { closeSheet(); backup(); }
        if (k === 'restore') { closeSheet(); $('#bkFile').click(); }
        if (k === 'print') { closeSheet(); jobCard(); }
        if (k === 'cnc') { closeSheet(); cncSheet(); }
      });
    });
  }
  const getSaved = () => { try { return JSON.parse(localStorage.getItem('bend.saved') || '[]'); } catch (e) { return []; } };
  // ---- job card: one printable A4 sheet (views, flat, steps, tools, time, QR) ----
  let jcView = null;
  function jcStage() {
    let st = $('#jcStage');
    if (!st) {
      st = document.createElement('div'); st.id = 'jcStage';
      st.innerHTML = '<canvas id="jcGl"></canvas><canvas id="jcFlat"></canvas><canvas id="jcBed"></canvas>';
      document.body.appendChild(st);
    }
    return st;
  }
  function jcViews(D) {
    jcStage();
    if (!jcView) jcView = new R3D.View($('#jcGl'));
    if (!jcView.ok) return {};
    const geo = Model.geometry(D, finalAng(D)), dims = Views.dimsFor(D, geo), bb = Views.bboxOf(geo);
    const B = new R3D.Builder(); Views.buildPart(B, D, geo); jcView.set([{ builder: B }]);
    const out = {};
    for (const name of ['iso', 'front', 'top', 'side']) {
      jcView.setView(name); jcView.fit(bb); jcView.cam.margin = 1.6; if (name === 'iso') jcView.cam.dist *= 1.15;
      jcView.render();
      const gl = jcView.cv, c = document.createElement('canvas'); c.width = gl.width; c.height = gl.height;
      const ctx = c.getContext('2d'); ctx.drawImage(gl, 0, 0);
      ctx.setTransform(gl.width / jcView.cssW, 0, 0, gl.height / jcView.cssH, 0, 0);
      Views.drawDims(ctx, jcView, dims, name);
      out[name] = c.toDataURL('image/png');
    }
    out.size = dims.size;
    return out;
  }
  async function jobCard() {
    if (!(S.D && !S.D.errors.length)) { toast(T('fixFirst')); return; }
    await ensurePlan(); if (!S.plan) return;
    const D = S.D, P = S.plan, part = S.part, m = part.meta || {}, q = Math.max(1, +m.qty || 1);
    const img = jcViews(D);
    Views.drawFlat($('#jcFlat'), D); const flat = $('#jcFlat').toDataURL('image/png');
    const ST = Model.stationsOf(part);
    let bed = '';
    if (ST) { drawBed($('#jcBed')); bed = $('#jcBed').toDataURL('image/png'); }
    let qr = '';
    try { qr = QR.svg(shareUrl(), 'L', 2); } catch (e) { qr = ''; }
    const c = cycleTime(P), sm = planSummary(P);
    const [W, Dp, H] = img.size || [0, 0, 0];
    const rows = P.steps.map(st => {
      const b = st.op.bend, close = st.op.kind === 'close', incl = close ? 0 : 180 - st.op.target;
      const sbi = b.type === 'std' && st.op.kind === 'bend' ? Model.springback(part, b, st.die.id, st.punch.id) : null;
      return `<tr class="${st.ok ? '' : 'bad'}"><td><b>${st.idx + 1}</b></td><td>${esc(opTitle(st))}</td>
        <td><b>${angLabel(st)}</b>${sbi && sbi.sb ? `<br><small>${T('prog')} ${f1(incl - sbi.sb)}°</small>` : ''}</td>
        <td>${b.sign > 0 ? '↑' : '↓'}</td>
        <td>${close ? '—' : `<b>${f1(st.gauge)}</b>${st.R > 0.5 ? `<br><small>R ${f1(st.R)}</small>` : ''}`}</td>
        <td>${st.station != null && st.station >= 0 ? `<b>${T('station')} ${st.station + 1}</b><br>` : ''}${esc(shortName(st.punch.name))} / ${esc(st.die.name)}</td>
        <td>${esc(handText(st).join(', '))}</td><td>${st.ok ? '✓' : '⚠ ' + esc(st.issues.map(issueText).join('; '))}</td></tr>`;
    }).join('');
    const groups = setupGroups(P);
    const kv = (k, v) => v ? `<div><small>${k}</small><b>${esc(String(v))}</b></div>` : '';
    const el = $('#jobCard');
    el.innerHTML = `<div class="jc-bar"><button class="btn" id="jcClose">✕ ${T('close')}</button><button class="btn primary" id="jcPrint">🖨 ${T('printNow')}</button></div>
      <div class="jc-page">
        <header class="jc-head"><div class="jc-title"><h1>${esc(part.name || T('jobCard'))}</h1>
          <div class="jc-kv">${kv(T('customer'), m.customer)}${kv(T('jobNo'), m.job)}${kv(T('qty'), q)}${kv(T('material'), T(part.material) + ' ' + part.t + ' ' + T('mm'))}
            ${kv(T('blank'), f1(D.flat.w) + ' × ' + f1(D.flat.h) + ' ' + T('mm'))}${kv(T('outer'), f1(W) + ' × ' + f1(Dp) + ' × ' + f1(H))}
            ${part.film !== 'none' ? kv(T('film'), T(part.film)) : ''}${kv(T('date'), new Date().toLocaleDateString())}</div></div>
          ${qr ? `<div class="jc-qr">${qr}<small>${T('scanToOpen')}</small></div>` : ''}</header>
        <section class="jc-views">${['iso', 'front', 'top', 'side'].map(v => img[v] ? `<figure><img src="${img[v]}" alt=""><figcaption>${T(v === 'top' ? 'topv' : v)}</figcaption></figure>` : '').join('')}</section>
        <section class="jc-row"><figure class="jc-flat"><img src="${flat}" alt=""><figcaption>${T('blank')}</figcaption></figure>
          ${m.photo ? `<figure class="jc-photo"><img src="${m.photo}" alt=""><figcaption>${T('photo')}</figcaption></figure>` : ''}</section>
        <h2>${T('steps')} <small>${P.ok ? '✓ ' + T('allOk') : '⚠ ' + T('hasIssues')} · ${T(ST ? 'sumLineSt' : 'sumLine', sm)}</small></h2>
        <table class="jc-steps"><thead><tr><th>#</th><th>${T('jcBend')}</th><th>${T('jcAngle')}</th><th></th><th>X</th><th>${T('jcTool')}</th><th>${T('jcHand')}</th><th></th></tr></thead><tbody>${rows}</tbody></table>
        <section class="jc-row"><div class="jc-setup"><h2>${T('setup')}</h2>${groups.map((g, i) => `<div><b>${i + 1}. ${g.station != null ? T('station') + ' ' + (g.station + 1) + ': ' : ''}${esc(g.punch ? g.punch.name : '?')} + ${esc(g.die ? g.die.name : '?')}</b><br><small>${setupSub(g)}</small></div>`).join('')}
            ${bed ? `<img class="jc-bed" src="${bed}" alt="">` : ''}</div>
          <div class="jc-time"><h2>${T('prodTitle')}</h2><div class="jc-kv">${kv(T('perPart'), '≈ ' + fmtT(c.part))}${kv(T('batch') + ' × ' + q, '≈ ' + fmtT(c.part * q + c.setupT))}${kv(T('setupTime'), c.setupN + ' × ' + fmtT(Tools.lib.prefs.tSetup))}</div>
            ${m.notes ? `<h2>${T('notes')}</h2><p class="jc-notes">${esc(m.notes)}</p>` : ''}</div></section>
        <footer>${T('app')} · LEK NCP175-40 · ${new Date().toLocaleString()}</footer>
      </div>`;
    el.hidden = false; document.body.classList.add('jc');
    history.pushState({ jc: 1 }, '', '#card');
    $('#jcClose').onclick = () => history.back();
    $('#jcPrint').onclick = () => window.print();
  }
  // ---- controller program: Y, X, R, Z, angle, force and speeds per step ----
  const f2 = v => (Math.round(v * 100) / 100).toFixed(2);
  const cncRow = st => CNC.program(S.D, { steps: [st] }, S.part).rows[0];
  const yText = r => r.y == null ? T('cncRoll') : f2(r.y);
  function cncTile(st) {
    const r = cncRow(st);
    const sub = r.kind === 'close' ? T('cncStack', { v: f2(r.stack || 0) }) : r.kind === 'jog' ? T('cncJog') : r.prog != null ? T('cncProgAng') + ' ' + f1(r.prog) + '°' : '';
    return `<div class="tile wide cnc-tile"><small>${T(r.y != null && Tools.lib.prefs.cncYMode === 'abs' ? 'cncYAbs' : 'cncYDepth')}</small><b>${yText(r)}${r.y == null ? '' : ' ' + T('mm')}</b><i>${esc(sub)}</i></div>`;
  }
  const cncAction = r => handText({ handling: r.handling, idx: r.n - 1 }).join(', ');
  async function cncSheet() {
    if (!(S.D && !S.D.errors.length)) { toast(T('fixFirst')); return; }
    await ensurePlan(); if (!S.plan) return;
    const el = $('#jobCard');
    const draw = () => {
      const P = S.plan, part = S.part, D = S.D, pr = Tools.lib.prefs;
      const prog = CNC.program(D, P, part);
      const label = r => opTitle(P.steps[r.n - 1]);
      const cell = v => v == null || v === '' ? '—' : v;
      const rows = prog.rows.map(r => `<tr class="${r.ok ? '' : 'bad'}"><td><b>${r.n}</b></td><td>${esc(label(r))}<br><small>${r.sign > 0 ? '↑ ' + T('up') : '↓ ' + T('down')}</small></td>
        <td><b>${r.kind === 'close' ? 'HEM' : r.kind === 'jog' ? 'JOG' : f1(r.angle) + '°'}</b>${r.prog != null && r.sb ? `<br><small>${T('prog')} ${f1(r.prog)}°</small>` : ''}</td>
        <td class="y"><b>${yText(r)}</b>${r.kind === 'close' ? `<br><small>${T('cncStack', { v: f2(r.stack || 0) })}</small>` : r.kind === 'jog' ? `<br><small>${T('cncJog')}</small>` : ''}</td>
        <td><b>${cell(r.x == null ? null : f1(r.x))}</b></td><td>${cell(r.r == null ? null : f1(r.r))}</td>
        <td>${r.z.length ? r.z.map(z => (z >= 0 ? '+' : '−') + f1(Math.abs(z))).join('<br>') : '—'}</td>
        <td>${f1(r.len)}</td><td>${f1(r.force)}</td><td>${r.speed}</td><td>${f2(r.mute)}<br>${f2(r.open)}</td>
        <td>${r.station ? `<b>${T('station')} ${r.station}</b><br>` : ''}${esc(shortName(r.punch))} / ${esc(r.die)}</td><td>${esc(cncAction(r))}</td></tr>`).join('');
      const inp = (k, v) => `<input class="num" type="text" inputmode="decimal" data-cnc="${k}" value="${esc(String(v))}">`;
      el.innerHTML = `<div class="jc-bar"><button class="btn" id="jcClose">✕ ${T('close')}</button><span class="jc-acts"><button class="btn" id="cncCopy">⧉ ${T('cncCopy')}</button><button class="btn" id="cncCsv">⬇ CSV</button><button class="btn primary" id="jcPrint">🖨</button></span></div>
        <div class="jc-page jc-wide">
          <header class="jc-head"><div class="jc-title"><h1>🖥 ${T('cnc')} — ${esc(part.name || T('app'))}</h1>
            <div class="jc-kv"><div><small>${T('material')}</small><b>${esc(T(part.material) + ' ' + part.t + ' ' + T('mm'))}</b></div><div><small>${T('blank')}</small><b>${f1(D.flat.w)} × ${f1(D.flat.h)} ${T('mm')}</b></div>
              <div><small>${T('steps')}</small><b>${P.steps.length}</b></div><div><small>${T('cncMode')}</small><b>${T(prog.mode === 'abs' ? 'cncModeAbs' : 'cncModeDepth')}</b></div><div><small>${T('date')}</small><b>${new Date().toLocaleDateString()}</b></div></div></div></header>
          <details class="cnc-set noprint"><summary>⚙ ${T('cncSettings')}</summary>
            <div class="seg" style="margin-top:8px"><button class="${prog.mode !== 'abs' ? 'on' : ''}" data-cmode="depth">${T('cncModeDepth')}</button><button class="${prog.mode === 'abs' ? 'on' : ''}" data-cmode="abs">${T('cncModeAbs')}</button></div>
            <div class="row3">${prog.mode === 'abs' ? `<label>${T('cncY0')}${inp('cncY0', pr.cncY0)}</label><label>${T('cncH0')}${inp('cncH0', pr.cncH0)}</label>` : ''}<label>${T('cncXoff')}${inp('cncXoff', pr.cncXoff)}</label></div>
            <div class="row3"><label>${T('cncSpeed')}${inp('cncSpeed', pr.cncSpeed)}</label><label>${T('cncMute')}${inp('cncMute', pr.cncMute)}</label><label>${T('cncOpen')}${inp('cncOpen', pr.cncOpen)}</label></div>
            <p class="hint">${T(prog.mode === 'abs' ? 'cncAbsHint' : 'cncDepthHint')}</p></details>
          <div class="cnc-scroll"><table class="jc-steps cnc-tab"><thead><tr><th>#</th><th>${T('jcBend')}</th><th>${T('jcAngle')}</th><th>${T(prog.mode === 'abs' ? 'cncYAbs' : 'cncYDepth')}</th><th>X</th><th>R</th><th>Z</th><th>L</th><th>${T('t')}</th><th>${T('cncSpeedH')}</th><th>${T('cncMuteH')}</th><th>${T('jcTool')}</th><th>${T('jcHand')}</th></tr></thead><tbody>${rows}</tbody></table></div>
          <p class="cnc-note">${T('cncNote')}</p>
          <footer>${T('app')} · LEK NCP175-40 · ${new Date().toLocaleString()}</footer>
        </div>`;
      $('#jcClose').onclick = () => history.back();
      $('#jcPrint').onclick = () => window.print();
      const text = () => {
        const head = ['#', T('jcBend'), T('jcAngle'), T('prog'), 'Y', 'X', 'R', 'Z1', 'Z2', 'L', T('t'), T('jcTool'), T('jcHand')];
        return [head.join('\t'), ...prog.rows.map(r => [r.n, label(r), r.angle ?? (r.kind === 'close' ? 'HEM' : 'JOG'), r.prog ?? '', r.y == null ? T('cncRoll') : f2(r.y), r.x == null ? '' : f1(r.x), r.r ?? '', r.z[0] ?? '', r.z[1] ?? '', r.len, r.force, r.punch + ' / ' + r.die, cncAction(r)].join('\t'))].join('\n');
      };
      $('#cncCopy').onclick = async () => { try { await navigator.clipboard.writeText(text()); toast(T('cncCopied')); } catch (e) { toast('✕'); } };
      $('#cncCsv').onclick = () => {
        const name = (part.name || 'part').replace(/[^\w\-]+/g, '_') + '-program.csv';
        const blob = new Blob(['\ufeff' + CNC.csv(prog, label, cncAction)], { type: 'text/csv' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast(T('cncDl', { v: name }));
      };
      el.querySelectorAll('[data-cmode]').forEach(b => b.onclick = () => { Tools.lib.prefs.cncYMode = b.dataset.cmode; Tools.save(); draw(); el.querySelector('.cnc-set').open = true; });
      el.querySelectorAll('[data-cnc]').forEach(i => i.onchange = () => { const v = parseFloat(String(i.value).replace(',', '.')); if (isFinite(v)) { Tools.lib.prefs[i.dataset.cnc] = v; Tools.save(); } draw(); el.querySelector('.cnc-set').open = true; });
    };
    draw();
    if (el.hidden) { el.hidden = false; document.body.classList.add('jc'); history.pushState({ jc: 1 }, '', '#program'); }
  }
  function closeJobCard() { const el = $('#jobCard'); if (el && !el.hidden) { el.hidden = true; el.innerHTML = ''; document.body.classList.remove('jc'); } }
  // ---- part library: name, customer, job no, quantity, notes, photo, last made ----
  function putSaved(list) {
    try { localStorage.setItem('bend.saved', JSON.stringify(list.slice(0, 200))); return true; }
    catch (e) { toast(T('storeFull')); return false; }
  }
  // photo -> small JPEG data URL (keeps storage small)
  function shrinkPhoto(file, max = 320) {
    return new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
        res(c.toDataURL('image/jpeg', 0.7));
      };
      img.onerror = rej; img.src = url;
    });
  }
  function saveDialog() {
    const m = S.part.meta || {};
    const txt = (id, v, ph = '') => `<input class="num txtin" id="${id}" type="text" value="${esc(v || '')}" placeholder="${esc(ph)}">`;
    openSheet(T('save'), `<label class="field"><span>${T('name')}</span>${txt('svName', S.part.name)}</label>
      <div class="row"><label class="field"><span>${T('customer')}</span>${txt('svCust', m.customer)}</label><label class="field"><span>${T('jobNo')}</span>${txt('svJob', m.job)}</label></div>
      <div class="row"><label class="field"><span>${T('qty')}</span><input class="num" id="svQty" type="text" inputmode="numeric" value="${m.qty || 1}"></label>
        <label class="field"><span>${T('photo')}</span><label class="btn photo-btn">📷 ${T(m.photo ? 'photoChange' : 'photoAdd')}<input type="file" accept="image/*" capture="environment" id="svPhoto" hidden></label></label></div>
      <img class="sv-photo" id="svImg" ${m.photo ? `src="${m.photo}"` : 'hidden'} alt="">
      <label class="field"><span>${T('notes')}</span><textarea class="num txtin" id="svNotes" rows="3">${esc(m.notes || '')}</textarea></label>
      <button class="btn primary big" style="width:100%;margin-top:12px" id="svGo">${T('save')}</button>`, body => {
      let photo = m.photo || null;
      body.querySelector('#svPhoto').onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        try { photo = await shrinkPhoto(f); const im = body.querySelector('#svImg'); im.src = photo; im.hidden = false; } catch (er) { toast(T('photoBad')); }
      };
      body.querySelector('#svGo').onclick = () => {
        const v = id => body.querySelector(id).value.trim();
        const nm = v('#svName') || (T('partN') + ' ' + new Date().toLocaleString());
        S.part.name = nm;
        S.part.meta = Object.assign({}, m, { customer: v('#svCust'), job: v('#svJob'), notes: v('#svNotes'), qty: Math.max(1, Math.round(parseFloat(v('#svQty')) || 1)), photo });
        savePart();
        const all = getSaved(), old = all.find(x => x.name === nm);
        const list = all.filter(x => x.name !== nm); list.unshift({ name: nm, part: S.part, at: Date.now(), made: old && old.made });
        if (putSaved(list)) { closeSheet(); toast(T('savedOk')); }
      };
    });
  }
  function savedList(q = '') {
    const all = getSaved(), qq = q.trim().toLowerCase();
    const hay = x => [x.name, x.part.meta && x.part.meta.customer, x.part.meta && x.part.meta.job, x.part.meta && x.part.meta.notes, T(x.part.material), x.part.t + 'mm'].join(' ').toLowerCase();
    const rows = all.map((x, i) => ({ x, i })).filter(r => !qq || qq.split(/\s+/).every(w => hay(r.x).includes(w)));
    const day = t => t ? new Date(t).toLocaleDateString() : '—';
    const item = ({ x, i }) => { const m = x.part.meta || {};
      return `<div class="lib-item">${m.photo ? `<img src="${m.photo}" alt="">` : `<span class="ph">${esc((x.name || '?').slice(0, 1).toUpperCase())}</span>`}
        <div class="info"><b>${esc(x.name)}</b>
          <small>${[m.customer, m.job && '#' + m.job].filter(Boolean).map(esc).join(' · ') || '&nbsp;'}</small>
          <small class="hint">${esc(T(x.part.material))} ${x.part.t} mm${m.qty > 1 ? ' · ×' + m.qty : ''} · ${T('lastMade')}: ${day(x.made)}</small>
          ${m.notes ? `<small class="notes">${esc(m.notes)}</small>` : ''}
          <div class="acts"><button class="btn small primary" data-o="${i}">${T('load')}</button><button class="btn small" data-m="${i}">✓ ${T('madeToday')}</button><button class="btn small" data-c="${i}">⧉ ${T('duplicate')}</button><button class="btn small danger" data-d="${i}">✕</button></div></div></div>`; };
    const html = `<input class="num txtin" id="libQ" type="search" placeholder="🔍 ${T('searchParts')}" value="${esc(q)}">
      <small class="hint">${rows.length} / ${all.length}</small><div id="libRows">${rows.map(item).join('') || '<p class="hint">—</p>'}</div>`;
    openSheet(T('saved'), html, body => {
      const qi = body.querySelector('#libQ');
      qi.oninput = () => { const pos = qi.selectionStart; savedList(qi.value); const n = $('#libQ'); n.focus(); n.setSelectionRange(pos, pos); };
      body.onclick = e => {
        const b = e.target.closest('button'); if (!b) return;
        const list = getSaved();
        if (b.dataset.o != null) { S.part = JSON.parse(JSON.stringify(list[+b.dataset.o].part)); S.lastBox = null; S.matched = false; S.plan = null; closeSheet(); renderPartAll(); go('part'); return; }
        if (b.dataset.m != null) { list[+b.dataset.m].made = Date.now(); putSaved(list); savedList(qi.value); toast(T('madeOk')); return; }
        if (b.dataset.c != null) {
          const src = list[+b.dataset.c], names = new Set(list.map(x => x.name));
          let nm = src.name + ' (2)', k = 2; while (names.has(nm)) nm = `${src.name} (${++k})`;
          const part = JSON.parse(JSON.stringify(src.part)); part.name = nm;
          list.unshift({ name: nm, part, at: Date.now() }); putSaved(list); savedList(qi.value); toast(T('duplicated')); return;
        }
        if (b.dataset.d != null) { if (!confirm(T('confirmDel', { n: list[+b.dataset.d].name }))) return; list.splice(+b.dataset.d, 1); putSaved(list); savedList(qi.value); }
      };
    });
  }
  // ---- calibration: test bends -> K-factor / radius, springback ----
  function calSheet(pre) {
    const L = Tools.lib, mats = Object.keys(L.materials);
    const dies = L.dies.filter(d => d.on && d.kind === 'v'), pun = L.punches.filter(p => p.on && Tools.isBendPunch(p));
    const b0 = S.D && S.D.bends.find(b => b.type === 'std' && !b.cal) || (S.D && S.D.bends.find(b => b.type === 'std'));
    const p = Object.assign({ material: S.part.material, t: S.part.t, die: b0 ? b0.tool.die.id : dies[0].id, punch: b0 ? b0.tool.punch.id : pun[0].id }, pre);
    const opt = (list, cur, lab) => list.map(x => `<option value="${x}" ${x === cur ? 'selected' : ''}>${esc(lab(x))}</option>`).join('');
    const num = (id, ph = '', v = '') => `<input class="num" type="text" inputmode="decimal" id="${id}" placeholder="${ph}" value="${v}">`;
    const name = id => { const x = Tools.byId(id); return x ? x.name : id; };
    const rows = Tools.cal.map((c, i) => `<div class="saved-item"><span class="nm">${esc(T(c.material))} ${c.t} mm · ${esc(name(c.die))} · ${esc(name(c.punch).replace(/^Gooseneck\s*/i, ''))}<br><small class="hint">${c.K != null ? `K ${c.K.toFixed(3)} · r ${f1(c.r)} · BD ${f1(c.bd)}` : ''}${c.K != null && c.sbr != null ? ' · ' : ''}${c.sbr != null ? `${T('sbShort')} ${f1(c.sb)}°` : ''} · ${new Date(c.at).toLocaleDateString()}</small></span><button class="btn small danger" data-cd="${i}">✕</button></div>`).reverse().join('');
    openSheet('📏 ' + T('calibrate'), `
      <p class="hint">${T('calHow')}</p>
      <div class="row"><label class="field"><span>${T('material')}</span><select class="txt" id="cMat">${opt(mats, p.material, m => T(m))}</select></label>
        <label class="field"><span>${T('thickness')}</span>${num('cT', '', p.t)}</label></div>
      <div class="row"><label class="field"><span>${T('die')}</span><select class="txt" id="cDie">${opt(dies.map(d => d.id), p.die, name)}</select></label>
        <label class="field"><span>${T('punch')}</span><select class="txt" id="cPun">${opt(pun.map(x => x.id), p.punch, name)}</select></label></div>
      <label class="field"><span>${T('calBlank')}</span>${num('cBlank', '100')}</label>
      <div class="row"><label class="field"><span>${T('calLegA')}</span>${num('cA', '50.6')}</label><label class="field"><span>${T('calLegB')}</span>${num('cB', '50.6')}</label></div>
      <div class="row"><label class="field"><span>${T('calAng')}</span>${num('cAng', '90', '90')}</label><label class="field"><span>${T('calR')}</span>${num('cR', T('optional'))}</label></div>
      <label class="field"><span>${T('calProg')}</span>${num('cProg', T('optional'))}</label>
      <div id="calRes" class="cal-res"></div>
      <button class="btn primary big" style="width:100%" id="calSave" disabled>${T('calSave')}</button>
      <div class="lbl" style="margin-top:14px">${T('calList')} (${Tools.cal.length})</div>${rows || '<p class="hint">—</p>'}`, body => {
      const v = id => { const x = parseFloat(String(body.querySelector('#' + id).value).replace(',', '.')); return isFinite(x) ? x : null; };
      let cur = null;
      const calc = () => {
        cur = null;
        const t = v('cT'), blank = v('cBlank'), a = v('cA'), b = v('cB'), ang = v('cAng') || 90, rIn = v('cR'), prog = v('cProg');
        const die = Tools.byId(body.querySelector('#cDie').value), punch = Tools.byId(body.querySelector('#cPun').value), m = body.querySelector('#cMat').value;
        const out = body.querySelector('#calRes'), save = body.querySelector('#calSave');
        let html = '';
        if (t > 0 && blank > 0 && a > 0 && b > 0 && ang > 20 && ang < 175) {
          const r = rIn > 0 ? rIn : Model.airRadius(m, die, punch);
          const res = Model.solveCal({ t, blank, a, b, incl: ang, r });
          const ok = res.K > 0.1 && res.K < 0.65;
          html += `<div class="warn ${ok ? 'ok' : 'bad'}"><span>${ok ? '✓' : '⚠'} K = <b>${res.K.toFixed(3)}</b> · r = ${f1(r)} mm · ${T('calBD')} ${f1(res.bd)} mm${ok ? '' : '<br>' + T('calOdd')}</span></div>`;
          if (ok) cur = { material: m, t, die: die.id, punch: punch.id, K: res.K, r, bd: res.bd, blank, a, b, incl: ang };
        }
        if (prog > 0 && ang > 0 && Math.abs(ang - prog) < 20) {
          const sb = ang - prog;
          html += `<div class="warn ok">${T('sbShort')}: ${f1(sb)}°</div>`;
          cur = Object.assign(cur || { material: m, t, die: die.id, punch: punch.id }, { sbr: sb / (180 - ang), sb, prog, meas: ang });
        }
        out.innerHTML = html; save.disabled = !cur;
      };
      body.addEventListener('input', calc); body.addEventListener('change', calc);
      body.querySelector('#calSave').onclick = () => {
        if (!cur) return;
        Tools.addCal(cur); toast(T('calSaved'));
        S.plan = null; derive(); afterChange(); if (S.screen === 'check') renderCheck();
        calSheet({ material: cur.material, t: cur.t, die: cur.die, punch: cur.punch });
      };
      body.addEventListener('click', e => {
        const d = e.target.closest('[data-cd]'); if (!d) return;
        if (!confirm(T('sure'))) return;
        Tools.delCal(+d.dataset.cd);
        S.plan = null; derive(); afterChange(); if (S.screen === 'check') renderCheck(); calSheet(p);
      });
    });
  }
  // ---- backup / restore: all saved parts + tool library + current part in one JSON file ----
  async function backup() {
    const data = { app: 'bend-simulator', kind: 'backup', v: 1, at: new Date().toISOString(), lib: Tools.lib, cal: Tools.cal, saved: getSaved(), part: S.part };
    const name = 'bend-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    try {
      const file = new File([blob], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); toast(T('bkSaved', { v: name })); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast(T('bkSaved', { v: name }));
  }
  async function restore(file) {
    let d;
    try { d = JSON.parse(await file.text()); } catch (e) { d = null; }
    if (!d || d.app !== 'bend-simulator' || d.kind !== 'backup' || !Array.isArray(d.saved)) { toast(T('bkBad')); return; }
    const hasLib = d.lib && Array.isArray(d.lib.punches) && Array.isArray(d.lib.dies);
    if (!confirm(T('bkQ', { n: d.saved.length, lib: hasLib ? T('bkLib') : '' }))) return;
    const cur = getSaved(), key = x => x.name + '|' + x.at;
    const have = new Set(cur.map(key));
    let n = 0;
    for (const x of d.saved) if (x && x.part && x.part.edges && !have.has(key(x))) { cur.push(x); have.add(key(x)); n++; }
    localStorage.setItem('bend.saved', JSON.stringify(cur));
    if (hasLib) { Tools.setLib(d.lib, true); }
    if (Array.isArray(d.cal)) { const seen = new Set(Tools.cal.map(c => c.at + '|' + c.die)); Tools.setCal(Tools.cal.concat(d.cal.filter(c => c && !seen.has(c.at + '|' + c.die))), true); }
    S.plan = null; derive(); renderPartAll();
    toast(T('bkDone', { n }));
  }
  function shareUrl(part = S.part) {
    const p = JSON.parse(JSON.stringify(part)); if (p.meta) Reflect.deleteProperty(p.meta, 'photo');
    return location.origin + location.pathname + '#p=' + btoa(unescape(encodeURIComponent(JSON.stringify(p))));
  }
  async function share() {
    const url = shareUrl();
    try { if (navigator.share) { await navigator.share({ title: T('app'), url }); closeSheet(); return; } } catch (e) { }
    try { await navigator.clipboard.writeText(url); toast(T('copied')); } catch (e) { prompt(T('link'), url); }
    closeSheet();
  }
  // ================= DXF IMPORT =================
  async function importDXF(file) {
    let R;
    try { R = DXF.parse(await file.text()); } catch (e) { console.error(e); toast(T('dxfErr')); return; }
    const st = { R, mode: 'auto', t: S.part.t, name: file.name.replace(/\.dxf$/i, ''), A: null };
    st.A = DXF.analyze(R, st.mode);
    reviewDXF(st);
  }
  function reviewDXF(st) {
    const A = st.A;
    if (A.error) { toast(T(A.error)); return; }
    const notes = A.lines.filter(l => l.src === 'note').length;
    const W = [];
    if (!A.lines.length) W.push(`<div class="warn bad">⚠ ${T('noBends')}</div>`);
    else if (!notes) W.push(`<div class="warn bad">⚠ ${T('noNotes')}</div>`);
    else W.push(`<div class="warn ok">✓ ${T('someNotes')} (${notes}/${A.lines.length})</div>`);
    if (A.holes && A.holes.length) W.push(`<div class="warn ok">✓ ${T('holesW', { n: A.holes.length })}</div>`);
    if (A.warns.includes('cutoutSkip')) W.push(`<div class="warn">⚠ ${T('cutoutSkipW')}</div>`);
    if (A.warns.includes('diagonal')) W.push(`<div class="warn">⚠ ${T('diagW')}</div>`);
    let pre = null; try { if (A.lines.length) pre = DXF.toPart(A, { t: st.t, material: S.part.material, film: S.part.film }); } catch (e) { console.error(e); }
    if (pre && pre.warns.includes('secondary')) W.push(`<div class="warn">⚠ ${T('secW')}</div>`);
    if (pre && pre.warns.includes('holeOnBend')) W.push(`<div class="warn">⚠ ${T('holeOnBendW')}</div>`);
    if (pre && pre.warns.includes('cornerOdd')) W.push(`<div class="warn">⚠ ${T('cornerOddW')}</div>`);
    if (pre && pre.part.corners) W.push(`<div class="warn ok">✓ ${T('cornersW', { n: Object.keys(pre.part.corners).length })}</div>`);
    if (pre && Model.EDGES.some(E => pre.part.edges[E].tabs)) W.push(`<div class="warn ok">✓ ${T('tabsW')}</div>`);
    if (pre && pre.part.relief && pre.part.relief.type !== 'none') W.push(`<div class="warn ok">✓ ${T('reliefW')} (${f1(pre.part.relief.size)} mm)</div>`);
    const TH = [0.88, 0.9, 0.95, 1, 1.2, 1.5, 2, 3];
    const rows = A.lines.map((l, i) => {
      const incl = l.bendAngle >= 179 ? 'HEM' : f1(180 - l.bendAngle);
      return `<div class="bl-row"><span class="n" style="background:${l.dir === 'up' ? PAL.blue : PAL.red}">${i + 1}</span>
        <div class="seg dir">${['up', 'down'].map(d => `<button class="${l.dir === d ? 'on' : ''}" data-v="${d}" data-x="dir:${i}:${d}">${d === 'up' ? '↑ ' + T('up') : '↓ ' + T('down')}</button>`).join('')}</div>
        <input class="num" type="text" inputmode="decimal" data-x="ang:${i}" value="${incl}">
        <small>${l.axis === 'v' ? '│' : '─'} ${f1(l.pos)} mm · L ${f1(l.hi - l.lo)} · ${l.src === 'note' ? T('srcNote') : l.src === 'layer' ? T('srcLayer') : T('srcDefault')}${l.r != null ? ' · R' + l.r : ''}</small></div>`;
    }).join('');
    openSheet(T('dxfReview'), `
      <canvas class="dxfpv" id="dxfPv"></canvas>
      <dl class="kv" style="margin-top:10px"><dt>${T('blankSize')}</dt><dd>${f1(A.W)} × ${f1(A.H)}</dd><dt>${T('bendsFound')}</dt><dd>${A.lines.length}</dd>
        ${pre ? `<dt>${T('base')}</dt><dd>${pre.part.x} × ${pre.part.y}</dd>` : ''}</dl>
      ${W.join('')}
      <div class="lbl" style="margin-top:12px">${T('bendLayer')}</div>
      <select class="txt" id="dxfLayer" style="width:100%;height:48px;border-radius:12px;font-size:17px;padding:0 8px">
        <option value="auto">${T('auto')}</option>${A.layerNames.map(n => `<option ${st.mode === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>
      <div class="lbl" style="margin-top:12px">${T('dxfThick')}</div>
      <div class="chips scroll">${TH.map(v => `<button class="chip ${+st.t === v ? 'on' : ''}" data-x="t:${v}">${v}</button>`).join('')}</div>
      <div style="margin-top:8px">${rows}</div>
      <button class="btn primary big" style="width:100%;margin-top:14px" id="dxfGo" ${pre ? '' : 'disabled'}>${T('doImport')} →</button>`, body => {
      drawDxfPreview(body.querySelector('#dxfPv'), A);
      body.querySelector('#dxfLayer').onchange = e => { st.mode = e.target.value; st.A = DXF.analyze(st.R, st.mode); reviewDXF(st); };
      body.addEventListener('click', e => {
        const b = e.target.closest('[data-x]'); if (!b || b.tagName === 'INPUT') return;
        const [k, a, v] = b.dataset.x.split(':');
        if (k === 'dir') { A.lines[+a].dir = v; A.lines[+a].src = A.lines[+a].src === 'default' ? 'user' : A.lines[+a].src; }
        if (k === 't') st.t = +a;
        const sc = $('#sheetBody').scrollTop; reviewDXF(st); $('#sheetBody').scrollTop = sc;
      });
      body.addEventListener('change', e => {
        const el = e.target; if (!el.dataset.x || !el.dataset.x.startsWith('ang:')) return;
        const i = +el.dataset.x.split(':')[1], v = el.value.trim().toUpperCase();
        if (v === 'HEM' || v === '0') A.lines[i].bendAngle = 180;
        else { const n = parseFloat(v.replace(',', '.')); if (n > 0 && n < 180) A.lines[i].bendAngle = 180 - n; }
        const sc = $('#sheetBody').scrollTop; reviewDXF(st); $('#sheetBody').scrollTop = sc;
      });
      body.querySelector('#dxfGo').onclick = () => {
        const out = DXF.toPart(A, { t: st.t, material: S.part.material, film: S.part.film, name: st.name });
        S.part = out.part; S.open = {}; S.lastBox = null; S.matched = false; S.plan = null;
        closeSheet(); renderPartAll(); go('part'); toast(T('importedOk'));
      };
    });
  }
  // ================= PHOTO / PDF -> PART (Claude) =================
  function keySheet(then) {
    const has = !!Photo.getKey();
    openSheet(T('phKeyT'), `
      <div class="hint">${T('phKeyInfo')}</div>
      <label class="field" style="margin-top:10px"><span>${T('phKeyL')}</span>
        <input class="txt" id="phKey" type="password" autocomplete="off" spellcheck="false" placeholder="${has ? '••••••••' : 'sk-ant-…'}"></label>
      <div class="warn" style="margin-top:10px">⚠ ${T('phKeyWarn')}</div>
      <button class="btn primary big" style="width:100%;margin-top:14px" id="phKeySave">${T('phKeySave')}</button>
      ${has ? `<button class="btn ghost" style="width:100%;margin-top:8px" id="phKeyDel">${T('phKeyDel')}</button>` : ''}`, body => {
      body.querySelector('#phKeySave').onclick = () => {
        const v = body.querySelector('#phKey').value.trim();
        if (v) Photo.setKey(v);
        if (!Photo.getKey()) { toast(T('phKeyNeed')); return; }
        closeSheet(); then && then();
      };
      const del = body.querySelector('#phKeyDel');
      if (del) del.onclick = () => { Photo.setKey(''); closeSheet(); toast(T('phKeyGone')); };
    });
  }
  async function importPhoto(file) {
    let f;
    try { f = await Photo.readFile(file); } catch (e) { console.error(e); toast(T(e && /^ph/.test(e.message) ? e.message : 'phImg')); return; }
    photoSheet({ f, hint: '', busy: false, err: null });
  }
  function photoSheet(st) {
    const pv = st.f.preview ? `<img class="phpv" src="${st.f.preview}" alt="">` : `<div class="phpdf">📄 ${esc(st.f.name)}</div>`;
    openSheet(T('phT'), `
      ${pv}
      ${st.busy ? `<div style="text-align:center;margin:18px 0"><div class="spin"></div><div class="hint">${T('phBusyT')}</div></div>` : `
      <label class="field" style="margin-top:10px"><span>${T('phHintL')}</span>
        <input class="txt" id="phHint" type="text" value="${esc(st.hint)}" placeholder="${T('phHintP')}"></label>
      ${st.err ? `<div class="warn bad">⚠ ${T(st.err.error)}${st.err.msg ? ' — ' + esc(st.err.msg) : ''}</div>` : ''}
      <div class="hint" style="margin-top:8px">${T('phCost')}</div>
      <button class="btn primary big" style="width:100%;margin-top:12px" id="phGo">${T('phGo')} →</button>
      <button class="btn ghost" style="width:100%;margin-top:8px" id="phKeyBtn">🔑 ${T(Photo.getKey() ? 'phKeyChange' : 'phKeyT')}</button>`}`, body => {
      if (st.busy) return;
      body.querySelector('#phKeyBtn').onclick = () => keySheet(() => photoSheet(st));
      body.querySelector('#phGo').onclick = async () => {
        st.hint = body.querySelector('#phHint').value.trim();
        if (!Photo.getKey()) { keySheet(() => photoSheet(st)); return; }
        st.busy = true; st.err = null; photoSheet(st);
        const r = await Photo.ask(Photo.getKey(), st.f, st.hint);
        st.busy = false;
        if (r.error) { st.err = r; photoSheet(st); return; }
        const out = Photo.toPart(r.json, { t: S.part.t, material: S.part.material, film: S.part.film });
        if (out.error) { st.err = { error: out.error, msg: out.note || '' }; photoSheet(st); return; }
        photoReview(st, out);
      };
    });
  }
  function photoReview(st, out) {
    const p = out.part, W = [];
    const conf = out.confidence;
    W.push(`<div class="warn ${conf === 'high' ? 'ok' : conf === 'low' ? 'bad' : ''}">${conf === 'high' ? '✓' : '⚠'} ${T('phConf_' + conf)}</div>`);
    for (const w of out.warns) if (w !== 'phLow') W.push(`<div class="warn">⚠ ${T(w)}</div>`);
    if (out.note) W.push(`<div class="warn">💬 ${esc(out.note)}</div>`);
    let D = null; try { D = Model.derive(p); } catch (e) { console.error(e); }
    if (D && D.errors.length) W.push(`<div class="warn bad">⚠ ${T('phErrs', { n: D.errors.length })}</div>`);
    const keys = Model.EDGES.concat(Model.angledKeys(p));
    const rows = keys.filter(k => p.edges[k] && p.edges[k].fl.length).map(k => `<dt>${T('edge' + k)}</dt><dd>${esc(p.edges[k].fl.map(flSummary).join('  →  '))}</dd>`).join('');
    const cs = Object.entries(p.corners || {}).map(([k, c]) => `${k} ${c.type === 'round' ? 'R' + fmt(c.size) : fmt(c.size) + (c.size2 ? '×' + fmt(c.size2) : '')}`).join(', ');
    const TH = [0.88, 0.9, 0.95, 1, 1.2, 1.5, 2, 3];
    if (!TH.includes(+p.t)) TH.push(+p.t);
    openSheet(T('phReview'), `
      ${st.f.preview ? `<img class="phpv" src="${st.f.preview}" alt="">` : ''}
      <dl class="kv" style="margin-top:10px">
        ${p.name ? `<dt>${T('name')}</dt><dd>${esc(p.name)}</dd>` : ''}
        <dt>${T('base')}</dt><dd>${fmt(p.x)} × ${fmt(p.y)} (${T(p.dimMode === 'in' ? 'inside' : 'outside')})</dd>
        <dt>${T('material')}</dt><dd>${T(p.material)}</dd>
        ${rows || `<dt>${T('flanges')}</dt><dd>—</dd>`}
        ${cs ? `<dt>${T('corners')}</dt><dd>${esc(cs)}</dd>` : ''}
        ${p.holes ? `<dt>${T('cutTitle')}</dt><dd>${p.holes.length}</dd>` : ''}
      </dl>
      ${W.join('')}
      <div class="lbl" style="margin-top:12px">${T('thickness')}</div>
      <div class="chips scroll">${TH.sort((a, b) => a - b).map(v => `<button class="chip ${+p.t === v ? 'on' : ''}" data-t2="${v}">${v}</button>`).join('')}</div>
      <div class="hint" style="margin-top:8px">${T('phCheck')}</div>
      <button class="btn primary big" style="width:100%;margin-top:14px" id="phUse">${T('phUse')} →</button>
      <button class="btn ghost" style="width:100%;margin-top:8px" id="phAgain">↻ ${T('phAgain')}</button>`, body => {
      body.addEventListener('click', e => { const b = e.target.closest('[data-t2]'); if (!b) return; p.t = +b.dataset.t2; const sc = $('#sheetBody').scrollTop; photoReview(st, out); $('#sheetBody').scrollTop = sc; });
      body.querySelector('#phUse').onclick = () => {
        S.part = p; S.open = {}; S.lastBox = null; S.matched = false; S.plan = null;
        closeSheet(); renderPartAll(); go('part'); toast(T('importedOk'));
      };
      body.querySelector('#phAgain').onclick = () => photoSheet(st);
    });
  }
  function drawDxfPreview(cv, A) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2), r = cv.getBoundingClientRect();
    cv.width = r.width * dpr; cv.height = r.height * dpr;
    const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pad = 22, sc = Math.min((r.width - 2 * pad) / (A.W || 1), (r.height - 2 * pad) / (A.H || 1));
    const ox = (r.width - A.W * sc) / 2, oy = (r.height + A.H * sc) / 2;
    const P = p => [ox + p[0] * sc, oy - p[1] * sc];
    ctx.strokeStyle = PAL.ink; ctx.lineWidth = 1.5; ctx.beginPath();
    for (const s of A.outline) { const a = P(s.a), b = P(s.b); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); }
    ctx.stroke();
    ctx.font = '800 12px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    A.lines.forEach((l, i) => {
      const a = P(l.axis === 'v' ? [l.pos, l.lo] : [l.lo, l.pos]), b = P(l.axis === 'v' ? [l.pos, l.hi] : [l.hi, l.pos]);
      const col = l.dir === 'up' ? PAL.blue : PAL.red;
      ctx.strokeStyle = col; ctx.setLineDash([6, 4]); ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.setLineDash([]);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(m[0], m[1], 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(String(i + 1), m[0], m[1] + 0.5);
    });
  }

  function toolsEditor() {
    const L = Tools.lib, m = L.machine;
    const inp = (path, v, w) => `<input class="txt" data-lp="${path}" value="${esc(v == null ? '' : v)}" ${w ? '' : 'inputmode="decimal"'}>`;
    const sel = (path, cur, opts) => `<select class="txt" data-ls="${path}" style="width:100%;height:44px;border-radius:10px">${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
    const L2 = (a, b) => `<label>${a}${b}</label>`;
    const head = (k, i, x) => `<div class="tr-h"><input class="txt tr-name" data-lp="${k}.${i}.name" value="${esc(x.name)}" aria-label="${T('tName')}">
        <label class="tr-on"><input type="checkbox" data-lc="${k}.${i}.on" ${x.on ? 'checked' : ''}> ${T('tOn')}</label></div>
      <div class="tr-sub"><span class="tr-kind">${esc(T('k_' + x.kind))}</span>
        <button class="btn small ghost" data-tdup="${k}:${i}">⧉ ${T('dup')}</button><button class="btn small ghost" data-tdel="${k}:${i}" aria-label="${T('del')}">🗑</button></div>`;
    const punchRows = L.punches.map((p, i) => {
      const g = Tools.gooseDims(p), k = `punches.${i}`, bend = Tools.isBendPunch(p);
      return `<div class="tool-row" data-tool="${esc(p.id)}">${head('punches', i, p)}
      <div class="tool-pv"><canvas data-pv="p${i}"></canvas><div>
      <div class="row3">${L2(T('tHeight'), inp(k + '.height', p.height))}${L2(p.kind === 'radius' ? T('tRad') : T('tTipR'), inp(k + '.tipR', p.tipR))}${bend ? L2(T('tAngle'), inp(k + '.tipAngle', p.tipAngle)) : ''}</div>
      <div class="row3">${L2(T('tLoad'), inp(k + '.maxLoad', Tools.loadOf(p, true)))}${p.kind === 'straight' ? L2(T('tBodyW'), inp(k + '.bodyW', p.bodyW || 26)) : ''}${p.kind === 'offset' ? L2(T('offMaxH'), inp(k + '.maxH', p.maxH)) : ''}</div>
      ${p.kind === 'gooseneck' ? `<div class="row3">${L2(T('tBodyW'), inp(k + '.bodyW', g.bodyW))}${L2(T('tThroat'), inp(k + '.throat', g.throat))}<label>${T('tThrZ')}<span class="pair">${inp(k + '.throatZ0', g.throatZ0)}${inp(k + '.throatZ1', g.throatZ1)}</span></label></div>` : ''}
      </div></div>
      ${L2(T('tSegs'), inp(k + '.segs', p.segs, 1))}</div>`;
    }).join('');
    const radPunches = L.punches.filter(p => p.kind === 'radius');
    const dieRows = L.dies.map((d, i) => {
      const k = `dies.${i}`;
      return `<div class="tool-row" data-tool="${esc(d.id)}">${head('dies', i, d)}
      <div class="tool-pv"><canvas data-pv="d${i}"></canvas><div>
      <div class="row3">${d.kind !== 'offset' ? L2(T('tV'), inp(k + '.V', d.V)) : ''}${d.kind === 'v' ? L2(T('tAngle'), inp(k + '.angle', d.angle)) : ''}${L2(T('tHeight'), inp(k + '.height', d.height))}</div>
      <div class="row3">${L2(T('tWidth'), inp(k + '.width', d.width))}${L2(T('tLoad'), inp(k + '.maxLoad', Tools.loadOf(d, false)))}</div>
      ${d.kind === 'radius' ? L2(T('forPunch'), sel(k + '.forPunch', d.forPunch || '', [['', '—']].concat(radPunches.map(p => [p.id, p.name])))) : ''}
      </div></div>
      ${L2(T('tSegs'), inp(k + '.segs', d.segs, 1))}</div>`;
    }).join('');
    const addBar = (isP) => `<div class="tool-add"><select class="txt" id="${isP ? 'addPk' : 'addDk'}" aria-label="${T('tKind')}">${(isP ? Tools.PUNCH_KINDS : Tools.DIE_KINDS).map(x => `<option value="${x}">${esc(T('k_' + x))}</option>`).join('')}</select>
      <button class="btn" data-tadd="${isP ? 'p' : 'd'}">＋ ${T(isP ? 'addPunch' : 'addDie')}</button></div>`;
    openSheet(T('tools'), `
      <div class="tool-row"><div class="tr-h"><b>${T('mName')}: ${esc(m.name)}</b></div>
        <div class="row3"><label>${T('mTon')}${inp('machine.tonnage', m.tonnage)}</label><label>${T('mLen')}${inp('machine.length', m.length)}</label><label>${T('mBg')}${inp('machine.bgMax', m.bgMax)}</label></div>
        <div class="row3"><label>${T('mRmax')}${inp('machine.rMax', m.rMax)}</label><label>${T('mFingerH')}${inp('machine.fingerH', m.fingerH)}</label><label>${T('mMaxTpm')}${inp('machine.maxTpm', m.maxTpm)}</label></div>
        <p class="hint">${T('toolDataHint')}</p></div>
      <div class="tool-row"><div class="tr-h"><b>⏱ ${T('timesTitle')}</b></div>
        <div class="row3"><label>${T('tmLoad')}${inp('prefs.tLoad', L.prefs.tLoad)}</label><label>${T('tmPos')}${inp('prefs.tPos', L.prefs.tPos)}</label><label>${T('tmStroke')}${inp('prefs.tStroke', L.prefs.tStroke)}</label></div>
        <div class="row3"><label>${T('tmFlip')}${inp('prefs.tFlip', L.prefs.tFlip)}</label><label>${T('tmTurn')}${inp('prefs.tTurn', L.prefs.tTurn)}</label><label>${T('tmUnload')}${inp('prefs.tUnload', L.prefs.tUnload)}</label></div>
        <div class="row3"><label>${T('tmSetup')}${inp('prefs.tSetup', L.prefs.tSetup)}</label><label>${T('tmWalk')}${inp('prefs.tWalk', L.prefs.tWalk)}</label></div></div>
      <div class="tool-row"><div class="row"><label>${T('punchPref')}${sel('prefs.punchPref', L.prefs.punchPref, [['auto', T('auto')]].concat(L.punches.filter(Tools.isBendPunch).map(p => [p.id, p.name])))}</label>
        <label>${T('diePref')}${sel('prefs.diePref', L.prefs.diePref, [['auto', T('auto')]].concat(L.dies.filter(d => d.kind === 'v').map(d => [d.id, d.name])))}</label></div>
        <label>${T('kfac')}${inp('prefs.kOverride', L.prefs.kOverride)}</label></div>
      <p class="hint" style="margin-top:12px">${T('toolAddHint')}</p>
      <div class="lbl" style="margin-top:12px">${T('punch')}</div>${punchRows}${addBar(true)}
      <div class="lbl" style="margin-top:12px">${T('die')}</div>${dieRows}${addBar(false)}
      <button class="btn danger" style="width:100%;margin-top:8px" id="libReset">${T('reset')}</button>`, body => {
      const setL = (path, val) => { const ks = path.split('.'); let o = Tools.lib; for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]]; o[ks[ks.length - 1]] = val; Tools.save(); derive(); afterChange(); drawToolPreviews(body); };
      requestAnimationFrame(() => drawToolPreviews(body));
      body.addEventListener('change', e => {
        const el = e.target;
        if (el.dataset.lp) { const isStr = /(segs|name)$/.test(el.dataset.lp); let v = isStr ? el.value : parseFloat(el.value.replace(',', '.')); if (!isStr && Number.isNaN(v)) v = el.dataset.lp === 'prefs.kOverride' ? null : 0; setL(el.dataset.lp, v); }
        if (el.dataset.lc) setL(el.dataset.lc, el.checked);
        if (el.dataset.ls) setL(el.dataset.ls, el.value);
      });
      body.querySelector('#libReset').onclick = () => { Tools.reset(); derive(); afterChange(); toolsEditor(); };
      // add / duplicate / delete tools; the editor re-opens and scrolls to the changed row
      const reopen = id => { derive(); afterChange(); toolsEditor(); if (id) requestAnimationFrame(() => { const r = $(`#sheetBody [data-tool="${id}"]`); if (r) { r.scrollIntoView({ block: 'center' }); const n = r.querySelector('.tr-name'); if (n) n.focus({ preventScroll: true }); } }); };
      body.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.tadd) { const isP = b.dataset.tadd === 'p', kind = body.querySelector(isP ? '#addPk' : '#addDk').value; const x = Tools.addTool(isP, Tools.newTool(kind, isP)); toast(T('toolAdded', { n: x.name })); reopen(x.id); }
        else if (b.dataset.tdup) { const [k, i] = b.dataset.tdup.split(':'); const x = Tools.dupTool(k === 'punches', +i); reopen(x.id); }
        else if (b.dataset.tdel) {
          const [k, i] = b.dataset.tdel.split(':'), x = Tools.lib[k][+i];
          if (!confirm(T('confirmDel', { n: x.name }))) return;
          if (!Tools.delTool(k === 'punches', +i)) { toast(T('keepOne')); return; }
          reopen(null);
        }
      });
    });
  }

  // side-profile previews in the tool editor (punch tip down at the bottom, die below)
  function drawToolPreviews(body) {
    body.querySelectorAll('canvas[data-pv]').forEach(cv => {
      const k = cv.dataset.pv, i = +k.slice(1), isP = k[0] === 'p';
      const tool = isP ? Tools.lib.punches[i] : Tools.lib.dies[i]; if (!tool) return;
      const poly = isP ? Tools.punchShape(tool).outline : Tools.dieShape(tool).outline;
      const dpr = Math.min(window.devicePixelRatio || 1, 2), W = cv.clientWidth || 84, H = cv.clientHeight || 96;
      cv.width = W * dpr; cv.height = H * dpr;
      const ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      const bb = G.bbox2(poly), s = Math.min((W - 10) / (bb[2] - bb[0]), (H - 10) / (bb[3] - bb[1]));
      const X = y => W / 2 + (y - (bb[0] + bb[2]) / 2) * s, Y = z => H / 2 - (z - (bb[1] + bb[3]) / 2) * s;
      ctx.beginPath(); poly.forEach((p, j) => j ? ctx.lineTo(X(p[0]), Y(p[1])) : ctx.moveTo(X(p[0]), Y(p[1]))); ctx.closePath();
      ctx.fillStyle = isP ? PAL.mute : PAL.ink2; ctx.fill(); ctx.strokeStyle = PAL.ink; ctx.lineWidth = 1; ctx.stroke();
      ctx.fillStyle = PAL.ink2; ctx.font = '600 9px system-ui'; ctx.fillText(isP ? T('front') + ' ←' : '', 3, H - 3);
    });
  }

  // ================= INIT =================
  // launch splash: artwork + folding mark, once per session, tap to skip (MOTION.md 9)
  function splash() {
    $('#stepsNav').dataset.i = 0;
    try { if (sessionStorage.getItem('bend.splash') || reduced() || typeof Art === 'undefined' || /[#&]p=/.test(location.hash)) return; sessionStorage.setItem('bend.splash', 1); } catch (e) { return; }
    const el = document.createElement('div');
    el.className = 'splash';
    el.innerHTML = `<img src="${Art.sheet}" alt=""><div class="splash-t">${document.querySelector('.brand .mark').outerHTML}<b>${esc(T('app'))}</b><small>LEK NCP175-40</small></div>`;
    document.body.appendChild(el);
    const end = () => { if (el.classList.contains('gone')) return; el.classList.add('gone'); setTimeout(() => el.remove(), 280); };
    el.addEventListener('pointerdown', end);
    setTimeout(end, 760);
  }
  function init() {
    const fromLink = /p=/.test(location.hash);
    S.part = loadPart();
    Model.EDGES.forEach(E => { if (!S.part.edges[E]) S.part.edges[E] = { fl: [], ext0: 0, ext1: 0 }; });
    renderStatic(); renderPartAll(); partEvents(); checkEvents(); simEvents();
    splash();
    $('#bkFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) restore(f); });
    $('#dxfFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importDXF(f); });
    $('#photoFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importPhoto(f); });
    window.addEventListener('dragover', e => e.preventDefault());
    window.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && /\.dxf$/i.test(f.name)) importDXF(f); });
    $('#stepsNav').addEventListener('click', e => { const b = e.target.closest('button'); if (b && !b.disabled) go(b.dataset.scr); });
    $('#btnLang').addEventListener('click', () => { LANG = LANG === 'en' ? 'mn' : 'en'; localStorage.setItem('bend.lang', LANG); renderStatic(); renderPartAll(); if (S.screen === 'check') renderCheck(); if (S.screen === 'sim' && S.plan) { renderStepsList(); renderSetup(); renderToolPick(); renderStations(); renderProd(); renderStepCard(); drawSim(); if (S.op) renderOp(); } });
    $('#btnMenu').addEventListener('click', menu);
    $('#btnUndo').addEventListener('click', () => undoRedo(-1));
    $('#btnRedo').addEventListener('click', () => undoRedo(1));
    document.addEventListener('keydown', e => {
      if (S.screen !== 'part' || !(e.ctrlKey || e.metaKey) || /INPUT|TEXTAREA|SELECT/.test(document.activeElement && document.activeElement.tagName)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); undoRedo(-1); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); undoRedo(1); }
    });
    $('#busyCancel').addEventListener('click', () => { if (S._cancel) S._cancel(); });
    $('#sheetClose').addEventListener('click', closeSheet); $('#sheetBg').addEventListener('click', closeSheet);
    window.addEventListener('popstate', e => {
      closeSheet();
      if (!$('#jobCard').hidden) { closeJobCard(); return; }
      if (S.op) { exitOp(); return; }
      go((e.state && e.state.scr) || 'part', true);
    });
    $('#btnOp').addEventListener('click', enterOp);
    $('#btnCnc').addEventListener('click', cncSheet);
    $('#opPanel').addEventListener('click', e => { const b = e.target.closest('[data-op]'); if (b) opAction(b.dataset.op); });
    // swipe left/right on the operator panel
    let sx = null;
    $('#opPanel').addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
    $('#opPanel').addEventListener('touchend', e => { if (sx == null) return; const dx = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 70) opAction(dx < 0 ? 'next' : 'prev'); });
    document.addEventListener('visibilitychange', updateWake);
    document.addEventListener('fullscreenchange', () => { setTimeout(() => { if (S.screen === 'sim') drawSim(); }, 150); });
    history.replaceState({ scr: 'part' }, '', location.pathname);
    let rt = 0;
    window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => { if (S.screen === 'part') updatePreview(); if (S.screen === 'check' && chkView) drawCheck(); if (S.screen === 'sim') drawSim(); }, 120); });
    window.BEND = S; // debug
    restoreView(fromLink);
  }
  init();
})();
