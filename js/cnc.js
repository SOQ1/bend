// Controller program: one row per step with Y (ram depth), X, R, Z fingers, angle, tonnage, speeds.
// Generic table for typing into the press brake controller or importing as CSV.
const CNC = (() => {
  const r2 = v => Math.round(v * 100) / 100, r1 = v => Math.round(v * 10) / 10;

  const prefs = () => Object.assign({ cncYMode: 'depth', cncY0: 0, cncH0: 115, cncSpeed: 10, cncMute: 5, cncOpen: 50, cncXoff: 0 }, Tools.lib.prefs);

  // Y depth = how far the punch tip goes below the die top (mm, + = into the V, − = stays above the die)
  function depthOf(D, st, part) {
    const b = st.op.bend, t = D.t, k = st.op.kind;
    if (k === 'jog') return { depth: -t, kind: 'jog' };
    if (k === 'close') {
      const hs = Model.hemStyle(b.fl || {});
      if (hs === 'roll') return { depth: null, kind: 'roll' };
      const stack = hs === 'tear' ? 2 * t + (+b.fl.bulb || 2 * t) : hs === 'open' ? 2 * t + (+b.fl.gap || 0) : 2 * t;
      return { depth: -stack, kind: 'close', stack };
    }
    const sbi = b.type === 'std' ? Model.springback(part, b, st.die.id, st.punch.id) : { sb: 0 };
    const g = Math.min(st.op.target + (sbi.sb || 0), 178); // bend angle the punch must reach
    return { depth: -Planner.zTip(b, st.die, g, t), kind: 'bend', sb: sbi.sb || 0, progG: g };
  }

  function program(D, plan, part) {
    const p = prefs(), t = D.t;
    const rows = plan.steps.map(st => {
      const b = st.op.bend, k = st.op.kind, d = depthOf(D, st, part);
      const incl = k === 'close' ? 0 : 180 - st.op.target;
      const prog = d.kind === 'bend' ? 180 - d.progG : null;
      const H = (+st.punch.height || 0) + (+st.die.height || 0);
      const yAbs = d.depth == null ? null : +p.cncY0 + d.depth + (+p.cncH0 - H);
      const ch = D.chains[b.edge];
      return {
        n: st.idx + 1, id: st.op.id, kind: k, edge: b.edge, fi: b.fi, sign: b.sign,
        angle: k === 'close' ? null : r1(incl), prog: prog == null ? null : r1(prog), sb: r1(d.sb || 0),
        depth: d.depth == null ? null : r2(d.depth), y: yAbs == null ? null : r2(p.cncYMode === 'abs' ? yAbs : d.depth),
        mute: r2(-(t + +p.cncMute)), open: r2(-(+p.cncOpen)),
        x: k === 'close' || st.gauge == null ? null : r2(st.gauge + +p.cncXoff), r: k === 'close' ? null : r1(st.R || 0),
        z: k === 'close' ? [] : (st.fingers || []).map(r1),
        len: r1(ch ? ch.blen : 0), force: r1(st.force || 0), speed: +p.cncSpeed,
        punch: st.punch.name, die: st.die.name, V: st.die.V, station: st.station != null && st.station >= 0 ? st.station + 1 : null,
        handling: st.handling || {}, ok: st.ok, hem: k === 'close' ? Model.hemStyle(b.fl || {}) : null, stack: d.stack ? r2(d.stack) : null,
      };
    });
    return { rows, t, material: part.material, mode: p.cncYMode, prefs: p };
  }

  const COLS = ['n', 'bend', 'dir', 'angle', 'prog', 'y', 'x', 'r', 'z1', 'z2', 'len', 'force', 'speed', 'mute', 'open', 'punch', 'die', 'station', 'action'];
  // CSV with '.' decimals; label(row) and action(row) are supplied by the app (translated text)
  function csv(prog, label, action) {
    const q = v => { const s = v == null ? '' : String(v); return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const head = COLS.map(c => c === 'y' ? (prog.mode === 'abs' ? 'y_abs' : 'y_depth') : c);
    const lines = prog.rows.map(r => [r.n, label(r), r.sign > 0 ? 'up' : 'down', r.angle, r.prog, r.y, r.x, r.r, r.z[0], r.z[1], r.len, r.force, r.speed, r.mute, r.open, r.punch, r.die, r.station, action(r)].map(q).join(','));
    return [head.join(','), ...lines].join('\r\n') + '\r\n';
  }

  return { program, depthOf, csv, COLS };
})();
if (typeof module !== 'undefined') module.exports = CNC;
