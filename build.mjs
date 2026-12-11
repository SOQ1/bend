// 1) Stamp a content-hash version into index.html (?v=...) and sw.js (cache name), so phones always get fresh files.
// 2) Inline css + js (and the planner worker) into one self-contained HTML file: dist/bend-simulator.html
// Usage: node build.mjs
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const root = dirname(fileURLToPath(import.meta.url));
const rd = f => readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n'); // LF everywhere: same output on Windows and Linux

// ---- version stamp ----
const srcFiles = ['css/app.css', ...readdirSync(join(root, 'js')).filter(f => f.endsWith('.js')).sort().map(f => 'js/' + f), 'manifest.webmanifest'];
const h = createHash('sha256');
for (const f of srcFiles) h.update(f + '\0' + rd(f));
const V = h.digest('hex').slice(0, 10);

let index = rd('index.html').replace(/\?v=[\w-]+/g, '?v=' + V);
writeFileSync(join(root, 'index.html'), index);
writeFileSync(join(root, 'sw.js'), rd('sw.js').replace(/const V = '[^']*';/, `const V = '${V}';`));

// ---- single-file build ----
let html = index;
html = html.replace(/<link rel="stylesheet" href="([^"?]+)(\?[^"]*)?">/g, (_, f) => `<style>\n${rd(f)}\n</style>`);
html = html.replace(/<script src="([^"?]+)(\?[^"]*)?"><\/script>/g, (_, f) => `<script>\n${rd(f).replace(/<\/script/gi, '<\\/script')}\n</script>`);
// worker source as inert text; the app starts it from a Blob
const wsrc = ['js/geom.js', 'js/tools.js', 'js/model.js', 'js/planner.js', 'js/worker.js'].map(rd).join('\n;\n').replace(/<\/script/gi, '<\\/script');
html = html.replace('</body>', `<script type="text/plain" id="workerSrc">\n${wsrc}\n</script>\n</body>`);
// the single file cannot use the manifest / service worker / icons
html = html.replace(/<link rel="(manifest|icon|apple-touch-icon)"[^>]*>\n?/g, '');
html = html.replace(/<script>\s*if \('serviceWorker'[\s\S]*?<\/script>\n?/, '');
mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'bend-simulator.html'), html);
console.log('version', V, '| dist/bend-simulator.html', (html.length / 1024).toFixed(1), 'KB');
