// Loads the browser scripts into a Node VM context (no DOM needed for the math).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const js = join(dirname(fileURLToPath(import.meta.url)), '..', 'js');
const NAMES = { geom: 'G', tools: 'Tools', model: 'Model', planner: 'Planner', views: 'Views', dxf: 'DXF', qr: 'QR', cnc: 'CNC', photo: 'Photo', worker: null };

export function load(files = ['geom', 'tools', 'model', 'planner', 'views', 'dxf'], { storage = {} } = {}) {
  const ctx = {
    console, setTimeout, clearTimeout,
    localStorage: { getItem: k => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } },
    window: { devicePixelRatio: 1 },
  };
  vm.createContext(ctx);
  for (const f of files) {
    const g = NAMES[f];
    vm.runInContext(readFileSync(join(js, f + '.js'), 'utf8') + (g ? `;globalThis.${g}=${g};` : ''), ctx, { filename: f + '.js' });
  }
  return ctx;
}

export const src = f => readFileSync(join(js, f + '.js'), 'utf8');

// a part from a compact description: { x, y, t, edges: { R: [[len, angle, dir, type]] } }
export function part(M, d) {
  const p = M.newPart();
  Object.assign(p, { x: d.x ?? p.x, y: d.y ?? p.y, t: d.t ?? p.t, material: d.material ?? p.material });
  for (const E of M.EDGES) p.edges[E] = { fl: [], ext0: 0, ext1: 0 };
  for (const [E, list] of Object.entries(d.edges || {}))
    p.edges[E].fl = list.map(([len, angle = 90, dir = 'up', type = 'std']) => Object.assign(M.newFlange(len), { angle, dir, type }));
  if (d.avail) p.avail = d.avail;
  if (d.stepTool) p.stepTool = d.stepTool;
  if (d.stations) { p.useStations = true; p.stations = d.stations; }
  if (d.seqOrder) p.seqOrder = d.seqOrder;
  return p;
}
