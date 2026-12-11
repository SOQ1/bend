/* Planner worker: runs the sequence search off the main thread.
   In the single-file build the planner sources are prepended, so importScripts is skipped. */
'use strict';
if (typeof Planner === 'undefined') {
  const q = self.location.search || '';
  importScripts('geom.js' + q, 'tools.js' + q, 'model.js' + q, 'planner.js' + q);
}
self.onmessage = async e => {
  const { id, part, lib, cal, order } = e.data;
  try {
    Tools.setLib(lib); Tools.setCal(cal || []);
    const D = Model.derive(part);
    let last = 0;
    const P = await Planner.plan(D, p => { const now = Date.now(); if (now - last > 80) { last = now; self.postMessage({ id, prog: p }); } }, order);
    self.postMessage({ id, done: Planner.compact(P) });
  } catch (err) {
    self.postMessage({ id, err: String(err && err.message || err) });
  }
};
